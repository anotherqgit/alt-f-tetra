use alt_f_tetra_core::{
    ActivePiece, Cell, GameState, GameStats, HandlingConfig, InputFrame, InputTranslator,
    MatchStatus, PlayerReplay, RawInputState, Replay, Ruleset, ScenarioConfig,
    REPLAY_SCHEMA_VERSION,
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
    stats: GameStats,
    sentinel: Option<SentinelSnapshot>,
    state_hash: String,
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
    cell_buf: Vec<u16>,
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
        Ok(Self {
            state,
            cell_buf: vec![0u16; cap],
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
        Ok(Self {
            state,
            cell_buf: vec![0u16; cap],
        })
    }

    pub fn step(&mut self, input_bits: u16) -> Result<String, JsValue> {
        let events = self.state.step(InputFrame::new(input_bits));
        serde_json::to_string(&events)
            .map_err(|e| JsValue::from_str(&format!("serialize events: {e}")))
    }

    pub fn queue_garbage(&mut self, lines: u32) -> Result<String, JsValue> {
        let ev = self.state.queue_garbage(lines);
        serde_json::to_string(&ev)
            .map_err(|e| JsValue::from_str(&format!("serialize event: {e}")))
    }

    pub fn queue_garbage_at(&mut self, lines: u32, hole_col: usize) -> Result<String, JsValue> {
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
            .map(|c| match *c {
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
            })
            .collect()
    }

    /// Refreshes internal WASM linear-memory cell buffer and returns length for zero-copy `Uint16Array` views.
    pub fn sync_cells_u16(&mut self) -> usize {
        let cells = self.state.board.cells();
        if self.cell_buf.len() != cells.len() {
            self.cell_buf.resize(cells.len(), 0);
        }
        for (dst, c) in self.cell_buf.iter_mut().zip(cells.iter()) {
            *dst = match *c {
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
            };
        }
        self.cell_buf.len()
    }

    /// Raw pointer into WASM linear memory for zero-copy JS `Uint16Array` views.
    pub fn cells_ptr(&self) -> *const u16 {
        self.cell_buf.as_ptr()
    }

    pub fn snapshot_json(&self) -> Result<String, JsValue> {
        let cells: Vec<u16> = self
            .state
            .board
            .cells()
            .iter()
            .map(|c| match *c {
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
            })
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
