use alt_f_tetra_core::{
    bfs_reachable_placements, breed_rulesets, generate_frontier_world, prove_replay,
    search_futures_dag, synthesize_puzzle, verify_receipt_integrity, ActivePiece, BoardTopology,
    Cell, DeterministicCommand, GameState, GameStats, HandlingConfig, InputFrame, InputTranslator,
    MatchSpec, MatchStatus, NeuralSearchConfig, NexusWellState, PieceEconomyState, PlayerDnaBias,
    PlayerReplay, PuzzleSynthesisSpec, RawInputState, Replay, Ruleset, ScenarioConfig,
    SpatialNnueModel, StateDag, WorldFingerprint, ZkExecutionReceipt, REPLAY_SCHEMA_VERSION,
};
use serde::Serialize;
use wasm_bindgen::prelude::*;

#[derive(Serialize)]
struct SentinelSnapshot {
    name: String,
    hp: u32,
    max_hp: u32,
    phase_idx: usize,
    wave_timer: u32,
    wave_interval: u32,
    shield_hp: u32,
    shield_max: u32,
    stagger_ticks: u32,
}

#[derive(Serialize)]
struct RenderSnapshot {
    tick: u64,
    status: MatchStatus,
    width: usize,
    height: usize,
    buffer_height: usize,
    /// Flat row-major bottom-to-top grid:
    /// 0 = empty, 1..=65530 = piece_idx + 1, 65532 = divider, 65533 = bomb, 65534 = armored garbage, 65535 = garbage.
    cells: Vec<u16>,
    /// 1 if cell is currently invisible (Phantom mode), 0 if visible.
    invisible_mask: Vec<u8>,
    active: Option<ActivePiece>,
    ghost_y: Option<i32>,
    hold_piece: Option<usize>,
    hold_slots: Vec<Option<usize>>,
    next_queue: Vec<usize>,
    pending_garbage: u32,
    ready_garbage: u32,
    combo: i32,
    b2b_count: u32,
    surge_bank: u32,
    charge_meter: u32,
    effective_ceiling: usize,
    hot_zone_y: Option<usize>,
    arrangements_completed: u32,
    arrangement_cells: Vec<(usize, usize)>,
    colored_setups_completed: u32,
    colored_setup_tier: u8,
    colored_setup_cells: Vec<(usize, usize, u16)>,
    campaign_mods: Vec<u16>,
    hazard_col: i32,
    solar_flare_ticks: u32,
    vanguard_shield_left: u32,
    celestial_ward_ready: bool,
    chrono_charges: u32,
    chrono_fork_active: bool,
    topology: BoardTopology,
    piece_economy: PieceEconomyState,
    ew_mode_active: bool,
    ew_spoof_ticks: u32,
    ew_scramble_ticks: u32,
    ew_trojan_active: bool,
    nexus_well: NexusWellState,
    last_railgun_path: Vec<(usize, usize)>,
    last_vm_fuel: u32,
    stats: GameStats,
    sentinel: Option<SentinelSnapshot>,
    state_hash: String,
}

#[inline]
fn encode_cell_u16(cell: Cell) -> u16 {
    match cell {
        Cell::Empty => 0u16,
        Cell::Piece(id) => id.saturating_add(1),
        Cell::SpecialGarbage(k) => 65500u16.saturating_add(k as u16),
        Cell::IceGarbage => 65527u16,
        Cell::HeavyGarbage => 65528u16,
        Cell::SparkGarbage => 65529u16,
        Cell::StealthGarbage => 65530u16,
        Cell::ShiftGarbage => 65531u16,
        Cell::Divider => 65532u16,
        Cell::Bomb => 65533u16,
        Cell::ArmoredGarbage => 65534u16,
        Cell::Garbage => u16::MAX,
    }
}

fn parse_seed(seed_hex: &str) -> Result<[u8; 32], JsValue> {
    let bytes = hex::decode(seed_hex)
        .map_err(|e| JsValue::from_str(&format!("invalid seed hex: {e}")))?;
    if bytes.len() != 32 {
        return Err(JsValue::from_str("seed must be exactly 32 bytes (64 hex chars)"));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

#[wasm_bindgen]
pub struct WasmGame {
    state: GameState,
    dag: StateDag,
    cell_buf: Vec<u16>,
    /// Binary flat-buffer render ABI: `[width, height, tick_lo, b2b, combo, pending_g, active_idx, active_x, active_y, active_rot, ghost_y, ...cells, ...neighbor_masks]`.
    render_bin_buf: Vec<u16>,
    pending_garb_since_commit: u32,
    rollback_snapshots_enabled: bool,
}

#[wasm_bindgen]
impl WasmGame {
    #[wasm_bindgen(constructor)]
    pub fn new(ruleset_json: &str, seed_hex: &str) -> Result<WasmGame, JsValue> {
        let ruleset = Ruleset::from_json(ruleset_json)
            .map_err(|e| JsValue::from_str(&format!("{e}")))?;
        let seed = parse_seed(seed_hex)?;
        let state = GameState::new(ruleset, seed)
            .map_err(|e| JsValue::from_str(&format!("{e}")))?;
        let cap = state.board.width * state.board.height;
        let dag = StateDag::new(state.clone(), 256);
        Ok(Self {
            state,
            dag,
            cell_buf: vec![0u16; cap],
            render_bin_buf: vec![0u16; 16 + cap * 2],
            pending_garb_since_commit: 0,
            rollback_snapshots_enabled: false,
        })
    }

    pub fn new_with_scenario(
        ruleset_json: &str,
        seed_hex: &str,
        scenario_json: &str,
    ) -> Result<WasmGame, JsValue> {
        let ruleset = Ruleset::from_json(ruleset_json)
            .map_err(|e| JsValue::from_str(&format!("{e}")))?;
        let seed = parse_seed(seed_hex)?;
        let scenario: Option<ScenarioConfig> = if scenario_json.trim().is_empty() {
            None
        } else {
            Some(
                serde_json::from_str(scenario_json)
                    .map_err(|e| JsValue::from_str(&format!("invalid scenario json: {e}")))?,
            )
        };
        let state = GameState::new_with_scenario(ruleset, seed, scenario)
            .map_err(|e| JsValue::from_str(&format!("{e}")))?;
        let cap = state.board.width * state.board.height;
        let dag = StateDag::new(state.clone(), 256);
        Ok(Self {
            state,
            dag,
            cell_buf: vec![0u16; cap],
            render_bin_buf: vec![0u16; 16 + cap * 2],
            pending_garb_since_commit: 0,
            rollback_snapshots_enabled: false,
        })
    }

    pub fn set_rollback_snapshots(&mut self, enabled: bool) {
        self.rollback_snapshots_enabled = enabled;
    }

    pub fn step(&mut self, input_bits: u16) -> Result<String, JsValue> {
        let events = self.state.step(InputFrame::new(input_bits));
        let g = self.pending_garb_since_commit;
        self.pending_garb_since_commit = 0;
        // Only commit per-tick DAG snapshots when Chrono-Fork / rollback timeline is active
        if self.state.ruleset.mechanics.chrono_fork_enabled
            || self.rollback_snapshots_enabled
            || self.dag.fork_head.is_some()
        {
            let parent = self.dag.active_head;
            let new_id = self.dag.commit(parent, 0, input_bits, g, self.state.clone());
            self.dag.active_head = new_id;
            // Advance parallel Chrono-Fork timeline whenever a fork is active
            if self.dag.fork_head.is_some() {
                let _ = self.dag.step_fork(input_bits, g);
            }
        }
        serde_json::to_string(&events)
            .map_err(|e| JsValue::from_str(&format!("serialize events: {e}")))
    }

    pub fn queue_garbage(&mut self, lines: u32) -> Result<String, JsValue> {
        self.pending_garb_since_commit = self.pending_garb_since_commit.saturating_add(lines);
        let ev = self.state.queue_garbage(lines);
        serde_json::to_string(&ev)
            .map_err(|e| JsValue::from_str(&format!("serialize event: {e}")))
    }

    /// 7σ Engine #2: O(1) rollback to any cached snapshot at or before `target_tick` in the DAG ring buffer.
    /// Returns the restored tick, or -1 if no snapshot exists at/before `target_tick`.
    pub fn rollback_to_tick(&mut self, target_tick: u64) -> i64 {
        if let Some(node_id) = self.dag.find_ancestor_at_or_before(target_tick) {
            if let Some(node) = self.dag.get(node_id) {
                self.state = (*node.state).clone();
                self.dag.active_head = node_id;
                self.pending_garb_since_commit = 0;
                return self.state.tick as i64;
            }
        }
        -1
    }

    /// 7σ Gameplay #1: Starts a Chrono-Fork branch from the current state (costs 1 Chrono Charge).
    pub fn chrono_fork(&mut self) -> bool {
        if self.state.chrono_charges == 0 || self.dag.fork_head.is_some() {
            return false;
        }
        self.state.chrono_charges -= 1;
        // Commit decremented charge to active_head before forking so collapsing cannot duplicate charges.
        let parent = self.dag.active_head;
        let updated_id = self.dag.commit(parent, 0, 0, 0, self.state.clone());
        self.dag.active_head = updated_id;
        self.dag.fork_from_active().is_some()
    }

    /// 7σ Gameplay #1: Collapses an active Chrono-Fork (`keep_fork == true` switches to forked branch).
    pub fn chrono_collapse(&mut self, keep_fork: bool) -> bool {
        if self.dag.fork_head.is_none() {
            return false;
        }
        let head = self.dag.collapse_fork(keep_fork);
        if let Some(node) = self.dag.get(head) {
            self.state = (*node.state).clone();
            return true;
        }
        false
    }

    /// 7σ Gameplay #1: Retroactively injects `lines` of garbage `ticks_ago` in the past and re-simulates forward!
    pub fn chrono_retroactive_garbage(&mut self, ticks_ago: u64, lines: u32) -> u64 {
        if let Some((new_head, resim_ticks)) = self.dag.retroactive_inject_garbage(ticks_ago, lines) {
            if let Some(node) = self.dag.get(new_head) {
                self.state = (*node.state).clone();
                return resim_ticks;
            }
        }
        0
    }

    /// 7σ Engine #2: Export DAG multiverse metadata as JSON.
    pub fn dag_meta_json(&self) -> Result<String, JsValue> {
        serde_json::to_string(&self.dag.list_meta())
            .map_err(|e| JsValue::from_str(&format!("serialize dag: {e}")))
    }

    /// 7σ Phase B: Number of retained warm checkpoints in the StateDag ring.
    pub fn warm_checkpoint_count(&self) -> usize {
        self.dag.warm_checkpoint_count()
    }

    /// 7σ Phase B: Apply a deterministic non-movement command from JSON.
    pub fn apply_command_json(&mut self, cmd_json: &str) -> Result<bool, JsValue> {
        let cmd: DeterministicCommand = serde_json::from_str(cmd_json)
            .map_err(|e| JsValue::from_str(&format!("invalid command json: {e}")))?;
        let applied = match cmd {
            DeterministicCommand::ChronoFork => self.chrono_fork(),
            DeterministicCommand::ChronoCollapse { accept } => self.chrono_collapse(accept),
            _ => self.state.apply_command(&cmd),
        };
        Ok(applied)
    }

    /// 7σ Gameplay #5: Buy a priority piece using Piece Economy credits.
    pub fn economy_buy_piece(&mut self, piece_idx: usize) -> bool {
        self.state.economy_buy_piece(piece_idx)
    }

    /// 7σ Gameplay #5: Short-sell S/Z flood for +120 credits and 3× T-piece payout in 8 locks.
    pub fn economy_short_sell(&mut self) -> bool {
        self.state.economy_short_sell()
    }

    /// 7σ Gameplay #7: Toggle Electronic Warfare vs Kinetic attack spending.
    pub fn toggle_ew_mode(&mut self) -> bool {
        self.state.toggle_ew_mode()
    }

    /// 7σ Gameplay #7: Apply an incoming Electronic Warfare pulse (1=Spoof, 2=Scramble, 3=Trojan).
    pub fn receive_ew_pulse(&mut self, mode: u8, duration_ticks: u32) {
        self.state.receive_ew_pulse(mode, duration_ticks);
    }

    /// 7σ Gameplay #8: Stamp a cell into the 4×4 Nexus micro-well; returns bonus attack if cleared.
    pub fn nexus_stamp_cell(&mut self, mx: usize, my: usize) -> u32 {
        self.state.nexus_stamp_cell(mx, my)
    }

    /// Full-Physics Rust State-Graph BFS Pathfinder (exact kicks, Möbius seam flips, custom topologies).
    pub fn bfs_reachable_placements_json(&self, max_nodes: usize) -> Result<String, JsValue> {
        let placements = bfs_reachable_placements(&self.state, max_nodes);
        serde_json::to_string(&placements)
            .map_err(|e| JsValue::from_str(&format!("serialize bfs placements: {e}")))
    }

    pub fn queue_garbage_at(&mut self, lines: u32, hole_col: usize) -> Result<String, JsValue> {
        self.pending_garb_since_commit = self.pending_garb_since_commit.saturating_add(lines);
        let ev = self.state.queue_garbage_at(lines, hole_col);
        serde_json::to_string(&ev)
            .map_err(|e| JsValue::from_str(&format!("serialize event: {e}")))
    }

    pub fn clear_board(&mut self) {
        self.state.clear_board_and_resume();
    }

    pub fn set_board_cell(&mut self, x: i32, y: i32, val: u16) {
        let cell = match val {
            0 => Cell::Empty,
            65535 => Cell::Garbage,
            65534 => Cell::ArmoredGarbage,
            65533 => Cell::Bomb,
            65532 => Cell::Divider,
            65531 => Cell::ShiftGarbage,
            65530 => Cell::StealthGarbage,
            65529 => Cell::SparkGarbage,
            65528 => Cell::HeavyGarbage,
            65527 => Cell::IceGarbage,
            65501..=65520 => Cell::SpecialGarbage((val - 65500) as u8),
            id => {
                let idx = (id - 1) as usize;
                let max_p = self.state.ruleset.pieces.len().max(1);
                Cell::Piece((idx % max_p) as u16)
            }
        };
        self.state.set_board_cell(x, y, cell);
    }

    pub fn set_queue_json(&mut self, names_json: &str) -> Result<(), JsValue> {
        let names: Vec<String> = serde_json::from_str(names_json)
            .map_err(|e| JsValue::from_str(&format!("invalid queue json: {e}")))?;
        self.state.set_queue_by_names(&names);
        Ok(())
    }

    pub fn set_hold_by_name(&mut self, name: &str) {
        self.state.set_hold_by_name(name);
    }

    pub fn set_active_by_name(&mut self, name: &str) {
        self.state.set_active_by_name(name);
    }

    pub fn state_hash(&self) -> String {
        self.state.state_hash_hex()
    }

    pub fn ruleset_hash(&self) -> Result<String, JsValue> {
        self.state
            .ruleset
            .hash()
            .map_err(|e| JsValue::from_str(&format!("{e}")))
    }

    pub fn tick(&self) -> u64 {
        self.state.tick
    }

    /// Zero-copy-friendly flat Uint16Array board cells view (avoids JSON encoding 400 cells per frame).
    pub fn snapshot_cells_u16(&self) -> Vec<u16> {
        self.state
            .board
            .cells()
            .iter()
            .copied()
            .map(encode_cell_u16)
            .collect()
    }

    /// Refreshes internal WASM linear-memory cell buffer and returns length for zero-copy `Uint16Array` views.
    pub fn sync_cells_u16(&mut self) -> usize {
        let cells = self.state.board.cells();
        if self.cell_buf.len() != cells.len() {
            self.cell_buf.resize(cells.len(), 0);
        }
        for (dst, &c) in self.cell_buf.iter_mut().zip(cells.iter()) {
            *dst = encode_cell_u16(c);
        }
        self.cell_buf.len()
    }

    /// Raw pointer into WASM linear memory for zero-copy JS `Uint16Array` views.
    pub fn cells_ptr(&self) -> *const u16 {
        self.cell_buf.as_ptr()
    }

    /// Binary Flat-Buffer Render ABI (zero JSON per frame):
    /// Header (16 u16s) + visible cells (`w * h`) + 4-bit connected-mino neighbor masks (`N=1, E=2, S=4, W=8`).
    pub fn sync_render_bin(&mut self) -> usize {
        let w = self.state.board.width;
        let h = self.state.board.height;
        let vis = w * h;
        let needed = 16 + vis * 2;
        if self.render_bin_buf.len() != needed {
            self.render_bin_buf.resize(needed, 0);
        }
        self.render_bin_buf[0] = w as u16;
        self.render_bin_buf[1] = h as u16;
        self.render_bin_buf[2] = (self.state.tick & 0xFFFF) as u16;
        self.render_bin_buf[3] = self.state.b2b_count.min(65535) as u16;
        self.render_bin_buf[4] = self.state.combo.max(0).min(65535) as u16;
        self.render_bin_buf[5] = self.state.total_pending_garbage().min(65535) as u16;
        if let Some(ref a) = self.state.active {
            self.render_bin_buf[6] = (a.piece_idx + 1) as u16;
            self.render_bin_buf[7] = (a.x + 128).clamp(0, 65535) as u16;
            self.render_bin_buf[8] = (a.y + 128).clamp(0, 65535) as u16;
            self.render_bin_buf[9] = a.rotation as u16;
            self.render_bin_buf[10] = a.lock_ticks.min(65535) as u16;
        } else {
            self.render_bin_buf[6] = 0;
        }
        self.render_bin_buf[11] = self.state.ghost_y().map(|gy| (gy + 128).clamp(0, 65535) as u16).unwrap_or(0);

        let cells = self.state.board.cells();
        for i in 0..vis {
            self.render_bin_buf[16 + i] = encode_cell_u16(cells.get(i).copied().unwrap_or(Cell::Empty));
        }
        // Compute 4-neighbor connected-mino autotiling masks (N=1, E=2, S=4, W=8)
        for y in 0..h {
            for x in 0..w {
                let idx = y * w + x;
                let v = self.render_bin_buf[16 + idx];
                let mut mask = 0u16;
                if v != 0 {
                    if y + 1 < h && self.render_bin_buf[16 + (y + 1) * w + x] == v { mask |= 1; }
                    if x + 1 < w && self.render_bin_buf[16 + y * w + (x + 1)] == v { mask |= 2; }
                    if y > 0 && self.render_bin_buf[16 + (y - 1) * w + x] == v { mask |= 4; }
                    if x > 0 && self.render_bin_buf[16 + y * w + (x - 1)] == v { mask |= 8; }
                }
                self.render_bin_buf[16 + vis + idx] = mask;
            }
        }
        needed
    }

    pub fn render_bin_ptr(&self) -> *const u16 {
        self.render_bin_buf.as_ptr()
    }

    pub fn snapshot_json(&self) -> Result<String, JsValue> {
        let cells: Vec<u16> = self
            .state
            .board
            .cells()
            .iter()
            .copied()
            .map(encode_cell_u16)
            .collect();

        let inv_after = self.state.ruleset.mechanics.invisible_after_ticks as u64;
        let cur_tick = self.state.tick;
        let invisible_mask: Vec<u8> = if inv_after == 0 {
            Vec::new()
        } else {
            self.state
                .board
                .cell_lock_ticks()
                .iter()
                .map(|&lt| {
                    if lt > 0 && cur_tick.saturating_sub(lt) >= inv_after {
                        1u8
                    } else {
                        0u8
                    }
                })
                .collect()
        };

        let sentinel = self.state.sentinel.as_ref().map(|b| SentinelSnapshot {
            name: b.config.name.clone(),
            hp: b.hp,
            max_hp: b.config.max_hp,
            phase_idx: b.phase_idx,
            wave_timer: b.wave_timer,
            wave_interval: b.wave_interval,
            shield_hp: b.shield_hp,
            shield_max: b.config.shield_max,
            stagger_ticks: b.stagger_ticks,
        });

        let snap = RenderSnapshot {
            tick: self.state.tick,
            status: self.state.status,
            width: self.state.board.width,
            height: self.state.board.height,
            buffer_height: self.state.board.buffer_height,
            cells,
            invisible_mask,
            active: self.state.active.clone(),
            ghost_y: self.state.ghost_y(),
            hold_piece: self.state.hold_piece,
            hold_slots: self.state.hold_slots.clone(),
            next_queue: self.state.next_queue.iter().copied().collect(),
            pending_garbage: self.state.total_pending_garbage(),
            ready_garbage: self.state.ready_garbage_lines(),
            combo: self.state.combo,
            b2b_count: self.state.b2b_count,
            surge_bank: self.state.surge_bank,
            charge_meter: self.state.charge_meter,
            effective_ceiling: self.state.effective_ceiling,
            hot_zone_y: self.state.hot_zone_y,
            arrangements_completed: self.state.arrangements_completed,
            arrangement_cells: self.state.arrangement_cells.clone(),
            colored_setups_completed: self.state.colored_setups_completed,
            colored_setup_tier: self.state.colored_setup_tier,
            colored_setup_cells: self.state.colored_setup_cells.clone(),
            campaign_mods: self.state.ruleset.mechanics.campaign_mods.clone(),
            hazard_col: self.state.hazard_col,
            solar_flare_ticks: self.state.solar_flare_ticks,
            vanguard_shield_left: self.state.vanguard_shield_left,
            celestial_ward_ready: self.state.has_cmod(146) && !self.state.celestial_ward_used,
            chrono_charges: self.state.chrono_charges,
            chrono_fork_active: self.dag.fork_head.is_some(),
            topology: self.state.effective_topology(),
            piece_economy: self.state.piece_economy.clone(),
            ew_mode_active: self.state.ew_mode_active,
            ew_spoof_ticks: self.state.ew_spoof_ticks,
            ew_scramble_ticks: self.state.ew_scramble_ticks,
            ew_trojan_active: self.state.ew_trojan_active,
            nexus_well: self.state.nexus_well.clone(),
            last_railgun_path: self.state.last_railgun_path.clone(),
            last_vm_fuel: self.state.last_vm_fuel,
            stats: self.state.stats.clone(),
            sentinel,
            state_hash: self.state.state_hash_hex(),
        };

        serde_json::to_string(&snap)
            .map_err(|e| JsValue::from_str(&format!("serialize snapshot: {e}")))
    }
}

#[wasm_bindgen]
pub struct WasmInputTranslator {
    inner: InputTranslator,
}

#[wasm_bindgen]
impl WasmInputTranslator {
    #[wasm_bindgen(constructor)]
    pub fn new(config_json: &str) -> Result<WasmInputTranslator, JsValue> {
        let cfg: HandlingConfig = serde_json::from_str(config_json)
            .map_err(|e| JsValue::from_str(&format!("invalid handling config: {e}")))?;
        Ok(Self {
            inner: InputTranslator::new(cfg),
        })
    }

    pub fn set_config(&mut self, config_json: &str) -> Result<(), JsValue> {
        let cfg: HandlingConfig = serde_json::from_str(config_json)
            .map_err(|e| JsValue::from_str(&format!("invalid handling config: {e}")))?;
        self.inner.config = cfg;
        Ok(())
    }

    pub fn on_piece_lock(&mut self) {
        self.inner.on_piece_lock();
    }

    pub fn translate(&mut self, raw_json: &str, just_spawned: bool) -> Result<u16, JsValue> {
        let raw: RawInputState = serde_json::from_str(raw_json)
            .map_err(|e| JsValue::from_str(&format!("invalid raw input: {e}")))?;
        Ok(self.inner.translate(raw, just_spawned).bits())
    }

    /// Zero-JSON bitmask translation for 60Hz hot paths:
    /// bit0=left, bit1=right, bit2=soft_drop, bit3=hard_drop,
    /// bit4=rotate_cw, bit5=rotate_ccw, bit6=rotate_180, bit7=hold, bit8=just_spawned.
    pub fn translate_mask(&mut self, mask: u16) -> u16 {
        let raw = RawInputState {
            left: (mask & (1 << 0)) != 0,
            right: (mask & (1 << 1)) != 0,
            soft_drop: (mask & (1 << 2)) != 0,
            hard_drop: (mask & (1 << 3)) != 0,
            rotate_cw: (mask & (1 << 4)) != 0,
            rotate_ccw: (mask & (1 << 5)) != 0,
            rotate_180: (mask & (1 << 6)) != 0,
            hold: (mask & (1 << 7)) != 0,
        };
        let just_spawned = (mask & (1 << 8)) != 0;
        self.inner.translate(raw, just_spawned).bits()
    }
}

#[wasm_bindgen]
pub fn hash_ruleset(ruleset_json: &str) -> Result<String, JsValue> {
    let ruleset = Ruleset::from_json(ruleset_json)
        .map_err(|e| JsValue::from_str(&format!("{e}")))?;
    ruleset
        .hash()
        .map_err(|e| JsValue::from_str(&format!("{e}")))
}

#[wasm_bindgen]
pub fn validate_ruleset(ruleset_json: &str) -> Result<String, JsValue> {
    let ruleset = Ruleset::from_json(ruleset_json)
        .map_err(|e| JsValue::from_str(&format!("{e}")))?;
    ruleset
        .canonical_json()
        .map_err(|e| JsValue::from_str(&format!("{e}")))
}

#[derive(Serialize)]
struct ResolvedMatchSpec {
    spec_hash: String,
    ruleset_hash: String,
    ruleset_json: String,
}

/// 7σ Phase B: Resolves a delta-patched `MatchSpec` against a base ruleset JSON.
#[wasm_bindgen]
pub fn resolve_match_spec_json(
    base_ruleset_json: &str,
    match_spec_json: &str,
) -> Result<String, JsValue> {
    let spec: MatchSpec = serde_json::from_str(match_spec_json)
        .map_err(|e| JsValue::from_str(&format!("invalid match spec json: {e}")))?;
    let ruleset = spec
        .resolve_ruleset(base_ruleset_json)
        .map_err(|e| JsValue::from_str(&e))?;
    let ruleset_json = ruleset
        .canonical_json()
        .map_err(|e| JsValue::from_str(&format!("{e}")))?;
    let ruleset_hash = ruleset
        .hash()
        .map_err(|e| JsValue::from_str(&format!("{e}")))?;
    let out = ResolvedMatchSpec {
        spec_hash: spec.canonical_hash_hex(),
        ruleset_hash,
        ruleset_json,
    };
    serde_json::to_string(&out)
        .map_err(|e| JsValue::from_str(&format!("serialize resolved match spec: {e}")))
}

#[wasm_bindgen]
pub fn verify_replay(replay_json: &str) -> Result<String, JsValue> {
    let replay: Replay = serde_json::from_str(replay_json)
        .map_err(|e| JsValue::from_str(&format!("invalid replay json: {e}")))?;
    let res = replay.verify();
    serde_json::to_string(&res)
        .map_err(|e| JsValue::from_str(&format!("serialize verification: {e}")))
}

#[wasm_bindgen]
pub fn encode_single_player_replay(
    ruleset_json: &str,
    seed_hex: &str,
    pubkey: &str,
    inputs_u16: &[u16],
    final_state_hash: &str,
    scenario_json: &str,
) -> Result<String, JsValue> {
    let ruleset = Ruleset::from_json(ruleset_json)
        .map_err(|e| JsValue::from_str(&format!("{e}")))?;
    let canon = ruleset
        .canonical_json()
        .map_err(|e| JsValue::from_str(&format!("{e}")))?;
    let ruleset_hash = ruleset
        .hash()
        .map_err(|e| JsValue::from_str(&format!("{e}")))?;
    let scenario: Option<ScenarioConfig> = if scenario_json.trim().is_empty() {
        None
    } else {
        Some(
            serde_json::from_str(scenario_json)
                .map_err(|e| JsValue::from_str(&format!("invalid scenario json: {e}")))?,
        )
    };
    let frames: Vec<InputFrame> = inputs_u16.iter().copied().map(InputFrame::new).collect();
    let player = PlayerReplay::from_frames(String::from(pubkey), &frames);
    let replay = Replay {
        schema_version: REPLAY_SCHEMA_VERSION,
        ruleset_hash,
        ruleset_json: canon,
        scenario,
        seed: String::from(seed_hex),
        players: vec![player],
        garbage_by_tick: Default::default(),
        final_state_hash: String::from(final_state_hash),
        signatures: Vec::new(),
    };
    serde_json::to_string_pretty(&replay)
        .map_err(|e| JsValue::from_str(&format!("serialize replay: {e}")))
}

/// 7σ Engine #4: Inverse-Problem Constraint Puzzle Synthesizer in WASM.
#[wasm_bindgen]
pub fn synthesize_puzzle_json(ruleset_json: &str, spec_json: &str) -> Result<String, JsValue> {
    let ruleset = Ruleset::from_json(ruleset_json)
        .map_err(|e| JsValue::from_str(&format!("{e}")))?;
    let spec: PuzzleSynthesisSpec = serde_json::from_str(spec_json)
        .map_err(|e| JsValue::from_str(&format!("invalid synthesis spec: {e}")))?;
    let puzzle = synthesize_puzzle(&ruleset, &spec)
        .map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&puzzle)
        .map_err(|e| JsValue::from_str(&format!("serialize puzzle: {e}")))
}

/// 7σ Gameplay #6: Darwinian Memetic Ruleset Evolution (deterministic crossover + mutation).
#[wasm_bindgen]
pub fn breed_rulesets_json(
    parent_a_json: &str,
    parent_b_json: &str,
    generation: u32,
    mutation_seed: u64,
    mutation_rate_pct: u8,
) -> Result<String, JsValue> {
    let pa = Ruleset::from_json(parent_a_json).map_err(|e| JsValue::from_str(&format!("{e}")))?;
    let pb = Ruleset::from_json(parent_b_json).map_err(|e| JsValue::from_str(&format!("{e}")))?;
    let evolved = breed_rulesets(&pa, &pb, generation, mutation_seed, mutation_rate_pct)
        .map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&evolved)
        .map_err(|e| JsValue::from_str(&format!("serialize evolved ruleset: {e}")))
}

/// 7σ Engine #1: Generate a deterministic ZK-VM-ready Execution Receipt from a replay.
#[wasm_bindgen]
pub fn prove_replay_zk_json(replay_json: &str, checkpoint_interval: u64) -> Result<String, JsValue> {
    let replay: Replay = serde_json::from_str(replay_json)
        .map_err(|e| JsValue::from_str(&format!("invalid replay json: {e}")))?;
    let receipt = prove_replay(&replay, checkpoint_interval)
        .map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string_pretty(&receipt)
        .map_err(|e| JsValue::from_str(&format!("serialize zk receipt: {e}")))
}

/// 7σ Engine #1: Verify a ZK Execution Receipt in O(checkpoints) without raw inputs.
#[wasm_bindgen]
pub fn verify_zk_receipt_json(receipt_json: &str) -> Result<bool, JsValue> {
    let receipt: ZkExecutionReceipt = serde_json::from_str(receipt_json)
        .map_err(|e| JsValue::from_str(&format!("invalid receipt json: {e}")))?;
    verify_receipt_integrity(&receipt)
        .map(|_| true)
        .map_err(|e| JsValue::from_str(&e))
}

/// Uncharted Expanse: Synthesizes a quality-gated, auto-calibrated infinite Frontier World.
#[wasm_bindgen]
pub fn generate_frontier_world_json(
    base_ruleset_json: &str,
    seed_hex: &str,
    epoch: u32,
    dna_bias_json: &str,
    recent_fingerprints_json: &str,
) -> Result<String, JsValue> {
    let base = Ruleset::from_json(base_ruleset_json)
        .map_err(|e| JsValue::from_str(&format!("{e}")))?;
    let mut seed = [0u8; 32];
    if let Ok(decoded) = hex::decode(seed_hex.trim()) {
        let len = decoded.len().min(32);
        seed[..len].copy_from_slice(&decoded[..len]);
    } else {
        for (i, b) in seed_hex.as_bytes().iter().take(32).enumerate() {
            seed[i] = *b;
        }
    }
    let bias: PlayerDnaBias = serde_json::from_str(dna_bias_json).unwrap_or_default();
    let recent: Vec<WorldFingerprint> =
        serde_json::from_str(recent_fingerprints_json).unwrap_or_default();
    let world = generate_frontier_world(&base, seed, epoch, &bias, &recent)
        .map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&world)
        .map_err(|e| JsValue::from_str(&format!("serialize frontier world: {e}")))
}

/// Rust/WASM 64-Dim Trained Spatial NNUE + Zero-Proxy Bitboard BFS & DAG/MCTS Futures Search.
/// Runs 20x-50x faster than JS with zero proxy reward hacking and real self-play trained weights!
#[wasm_bindgen]
pub fn wasm_neural_futures_search_json(
    bitboard_rows: &[u32],
    width: usize,
    height: usize,
    visible_queue: &[u32],
    hold_piece: i32,
    b2b: u32,
    combo: u32,
    pending_garbage: u32,
    pieces_locked: u32,
    ruleset_json: &str,
    config_json: &str,
) -> Result<String, JsValue> {
    let ruleset =
        Ruleset::from_json(ruleset_json).map_err(|e| JsValue::from_str(&format!("{e}")))?;
    let cfg: NeuralSearchConfig = serde_json::from_str(config_json).unwrap_or_default();
    let model = SpatialNnueModel::from_embedded();
    let queue_usize: Vec<usize> = visible_queue.iter().map(|&v| v as usize).collect();
    let out = search_futures_dag(
        &model,
        bitboard_rows,
        width,
        height,
        &queue_usize,
        hold_piece,
        b2b,
        combo,
        pending_garbage,
        pieces_locked as u64,
        &ruleset,
        &cfg,
    );
    serde_json::to_string(&out)
        .map_err(|e| JsValue::from_str(&format!("serialize neural futures output: {e}")))
}
