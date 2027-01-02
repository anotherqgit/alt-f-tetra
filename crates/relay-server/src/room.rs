use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::Instant;

use alt_f_tetra_core::{TopologyGraph, TopologyRuntime};
use alt_f_tetra_protocol::{
    normalize_pubkey_hex, CommitRevealSession, LobbyPlayer, PlayerConfig, ServerMessage,
};
use tokio::sync::{mpsc, watch};
use tracing::{debug, info};

use crate::matchmaking::QueueDefinition;

/// Snapshot of round data extracted before clearing state so `audit::spawn_round_audit`
/// can run outside the room lock.
pub struct RoundAuditSnapshot {
    pub room_id: String,
    pub ruleset_json: Option<String>,
    pub seed_hex: Option<String>,
    pub input_log: HashMap<String, Vec<(u64, u16, u32)>>,
    pub winner_pubkey: Option<String>,
    pub loser_pubkey: Option<String>,
    pub queue_id: Option<String>,
}

pub type Tx = mpsc::Sender<ServerMessage>;

pub const CONTROL_CHANNEL_CAP: usize = 64;
pub const INPUT_CHANNEL_CAP: usize = 256;
pub const INITIAL_SPECTATOR_CREDITS: u32 = 3;

pub const ALLOWED_MUTATOR_EFFECTS: &[&str] = &[
    "ice_floor_10s",
    "gravity_surge_2x",
    "bomb_garbage_leader",
    "mobius_pulse",
];

#[inline]
pub fn short_pk(pk: &str) -> &str {
    match pk.char_indices().nth(12) {
        Some((idx, _)) => &pk[..idx],
        None => pk,
    }
}

#[inline]
pub fn try_send_msg(tx: &Tx, msg: ServerMessage) {
    if let Err(mpsc::error::TrySendError::Full(_)) = tx.try_send(msg) {
        debug!("outbound peer channel full; dropping message");
    }
}

pub fn sanitize_player_config(mut cfg: PlayerConfig) -> PlayerConfig {
    cfg.callsign = cfg.callsign.trim().chars().take(32).collect();
    if cfg.callsign.is_empty() {
        cfg.callsign = String::from("Player");
    }
    cfg.team = cfg.team.trim().chars().take(16).collect();
    if cfg.team.is_empty() {
        cfg.team = String::from("FFA");
    }
    cfg.handicap_attack_pct = cfg.handicap_attack_pct.clamp(50, 200);
    cfg.handicap_garbage_delay_ticks = cfg.handicap_garbage_delay_ticks.min(180);
    cfg.start_garbage_lines = cfg.start_garbage_lines.min(12);
    cfg.color_accent = cfg.color_accent.trim().chars().take(16).collect();
    if cfg.color_accent.is_empty() {
        cfg.color_accent = String::from("#38bdf8");
    }
    cfg.target_mode = match cfg.target_mode.as_str() {
        "random" | "lowboard" | "highboard" | "payback" | "manual" => cfg.target_mode,
        _ => String::from("random"),
    };
    cfg.manual_target_pubkey = cfg
        .manual_target_pubkey
        .as_deref()
        .and_then(|pk| normalize_pubkey_hex(pk).ok());
    cfg
}

pub struct PeerConn {
    pub conn_id: u64,
    pub control_tx: Tx,
    pub input_tx: Tx,
    pub shutdown_tx: watch::Sender<bool>,
    pub config: PlayerConfig,
    pub board_height: u16,
    pub last_attacker: Option<String>,
    pub alive: bool,
    pub last_ew_pulse: Option<Instant>,
    pub last_chrono_ripple: Option<Instant>,
    pub last_nexus_stamp: Option<Instant>,
}

impl PeerConn {
    #[inline]
    pub fn send_control(&self, msg: ServerMessage) {
        if let Err(mpsc::error::TrySendError::Full(_)) = self.control_tx.try_send(msg) {
            debug!("control channel full; closing stalled peer socket");
            self.close_socket();
        }
    }

    #[inline]
    pub fn close_socket(&self) {
        let _ = self.shutdown_tx.send(true);
    }
}

pub struct Room {
    pub room_id: String,
    pub host_pubkey: String,
    pub ruleset_hash: String,
    pub ruleset_name: String,
    pub ruleset_json: Option<String>,
    pub ew_enabled: bool,
    pub chrono_enabled: bool,
    pub nexus_enabled: bool,
    pub turn_based_pieces: u32,
    pub first_to: u32,
    pub time_control_secs: u32,
    pub is_public: bool,
    pub room_topology: String,
    pub topology_graph: TopologyGraph,
    pub queue_id: Option<String>,
    pub per_player_rulesets: BTreeMap<String, String>,
    pub shared_nexus_cells: [u8; 16],
    pub active_seed_hex: Option<String>,
    pub round_input_log: BTreeMap<String, Vec<(u64, u16, u32)>>,
    pub attack_seq: u64,
    pub scores: BTreeMap<String, u32>,
    pub round_active: bool,
    pub round_number: u32,
    pub turn_owner: Option<String>,
    pub turn_seq: u32,
    pub banned: HashSet<String>,
    pub muted: HashSet<String>,
    pub max_players: usize,
    pub peers: HashMap<String, PeerConn>,
    pub spectator_credits_spent: HashMap<String, u32>,
    pub commit_reveal: CommitRevealSession,
    /// True once the room host has initiated commit-reveal.
    pub commit_started: bool,
    pub commit_started_at: Option<Instant>,
    pub created_at: Instant,
    pub reserved_pubkeys: Option<HashSet<String>>,
}

impl Room {
    pub fn new(
        room_id: String,
        host_pubkey: String,
        ruleset_hash: String,
        ruleset_name: String,
        ruleset_json: Option<String>,
    ) -> Self {
        let is_casual = room_id.starts_with("CASUAL-");
        let mut room = Self {
            room_id,
            host_pubkey,
            ruleset_hash,
            ruleset_name,
            ruleset_json,
            ew_enabled: false,
            chrono_enabled: false,
            nexus_enabled: false,
            turn_based_pieces: 0,
            first_to: if is_casual { 5 } else { 3 },
            time_control_secs: 0,
            is_public: false,
            room_topology: String::from("standard"),
            topology_graph: TopologyRuntime::builtin_topology("standard"),
            queue_id: None,
            per_player_rulesets: BTreeMap::new(),
            shared_nexus_cells: [0u8; 16],
            active_seed_hex: None,
            round_input_log: BTreeMap::new(),
            attack_seq: 0,
            scores: BTreeMap::new(),
            round_active: false,
            round_number: 0,
            turn_owner: None,
            turn_seq: 0,
            banned: HashSet::new(),
            muted: HashSet::new(),
            max_players: if is_casual { 2 } else { 32 },
            peers: HashMap::new(),
            spectator_credits_spent: HashMap::new(),
            commit_reveal: CommitRevealSession::new(),
            commit_started: false,
            commit_started_at: None,
            created_at: Instant::now(),
            reserved_pubkeys: None,
        };
        room.refresh_mechanic_flags();
        room
    }

    /// Pre-creates a matched room for a queue definition with reserved player slots.
    pub fn new_matched_room(
        room_id: String,
        host_pubkey: String,
        opponent_pubkey: String,
        queue_def: &QueueDefinition,
    ) -> Self {
        let mut room = Self::new(
            room_id,
            host_pubkey.clone(),
            queue_def.match_spec.clone(),
            queue_def.name.clone(),
            None,
        );
        room.first_to = queue_def.first_to.clamp(1, 20);
        room.max_players = queue_def.max_players.clamp(2, 32);
        room.queue_id = Some(queue_def.id.clone());
        let topo = match queue_def.match_spec.as_str() {
            "raid-boss-1vn" => "raid_boss",
            "koth-blitz" => "koth",
            "bounty-hunter" => "bounty",
            _ => "standard",
        };
        room.set_topology(topo.to_string());
        let mut reserved = HashSet::new();
        reserved.insert(host_pubkey);
        reserved.insert(opponent_pubkey);
        room.reserved_pubkeys = Some(reserved);
        room
    }

    pub fn set_topology(&mut self, topology: String) {
        self.topology_graph = TopologyRuntime::builtin_topology(&topology);
        self.room_topology = topology;
    }

    /// Parses mechanic feature flags from `ruleset_json` so EW/Chrono/Nexus cannot be used when disabled.
    pub fn refresh_mechanic_flags(&mut self) {
        self.ew_enabled = false;
        self.chrono_enabled = false;
        self.nexus_enabled = false;
        if let Some(ref js) = self.ruleset_json {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(js) {
                if let Some(mech) = v.get("mechanics") {
                    self.ew_enabled = mech
                        .get("info_warfare_enabled")
                        .and_then(|b| b.as_bool())
                        .unwrap_or(false);
                    self.chrono_enabled = mech
                        .get("chrono_fork_enabled")
                        .and_then(|b| b.as_bool())
                        .unwrap_or(false);
                    self.nexus_enabled = mech
                        .get("nexus_well_enabled")
                        .and_then(|b| b.as_bool())
                        .unwrap_or(false);
                }
            }
        }
    }

    pub fn reset_commit(&mut self) {
        self.commit_reveal.clear();
        self.commit_started = false;
        self.commit_started_at = None;
    }

    /// Applies a sanitized `PlayerConfig` update, locking competitive fields while a round is active.
    pub fn apply_player_config_update(
        &mut self,
        auth_pk: &str,
        conn_id: u64,
        config: PlayerConfig,
    ) -> Option<PlayerConfig> {
        let mut config = sanitize_player_config(config);
        let round_active = self.round_active;
        let mut reset_needed = false;
        {
            let peer = self.peers.get_mut(auth_pk)?;
            if peer.conn_id != conn_id {
                return None;
            }
            if round_active {
                config.spectator = peer.config.spectator;
                config.team = peer.config.team.clone();
                config.handicap_attack_pct = peer.config.handicap_attack_pct;
                config.handicap_garbage_delay_ticks = peer.config.handicap_garbage_delay_ticks;
                config.start_garbage_lines = peer.config.start_garbage_lines;
            } else if peer.config.spectator != config.spectator {
                reset_needed = true;
            }
            peer.config = config.clone();
        }
        if reset_needed {
            self.reset_commit();
        }
        Some(config)
    }

    fn role_for_peer(&self, pk: &str, team: &str) -> &'static str {
        match self.room_topology.as_str() {
            "raid_boss" | "raid-boss-1vn" => {
                if pk == self.host_pubkey {
                    "boss"
                } else {
                    "raider"
                }
            }
            "koth" => {
                if pk == self.host_pubkey {
                    "king"
                } else {
                    "challenger"
                }
            }
            "bounty" | "bounty-hunter" => "hunter",
            "teams" | "teams-2v2" => {
                if team.eq_ignore_ascii_case("A") {
                    "team_a"
                } else {
                    "team_b"
                }
            }
            _ => "player",
        }
    }

    pub fn is_valid_enemy(
        &self,
        sender_pk: &str,
        sender_team: &str,
        target_pk: &str,
        target_peer: &PeerConn,
    ) -> bool {
        if target_pk == sender_pk || !target_peer.alive || target_peer.config.spectator {
            return false;
        }
        if sender_team != "FFA" && !sender_team.is_empty() && target_peer.config.team == sender_team
        {
            return false;
        }
        let attacker_role = self.role_for_peer(sender_pk, sender_team);
        let defender_role = self.role_for_peer(target_pk, &target_peer.config.team);
        TopologyRuntime::is_valid_target(&self.topology_graph, attacker_role, defender_role)
    }

    /// Unified offensive target selector for `RelayAttack`, `RelayEwPulse`, and `RelayChronoRipple`.
    pub fn select_target(
        &mut self,
        sender_pk: &str,
        explicit_target: Option<&str>,
    ) -> Option<String> {
        let sender_peer = self.peers.get(sender_pk)?;
        let target_mode = sender_peer.config.target_mode.clone();
        let manual_pk = sender_peer.config.manual_target_pubkey.clone();
        let last_atk = sender_peer.last_attacker.clone();
        let sender_team = sender_peer.config.team.clone();

        let mut candidates: Vec<(String, u16)> = self
            .peers
            .iter()
            .filter(|(pk, p)| self.is_valid_enemy(sender_pk, &sender_team, pk, p))
            .map(|(pk, p)| (pk.clone(), p.board_height))
            .collect();
        candidates.sort_by(|a, b| a.0.cmp(&b.0));

        if candidates.is_empty() {
            return None;
        }

        if let Some(raw_target) = explicit_target {
            if let Ok(tpk) = normalize_pubkey_hex(raw_target) {
                if candidates.iter().any(|(c, _)| c == &tpk) {
                    return Some(tpk);
                }
            }
        }

        self.attack_seq = self.attack_seq.wrapping_add(1);
        if candidates.len() == 1 {
            return Some(candidates[0].0.clone());
        }

        let rand_idx = (((self
            .attack_seq
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407))
            >> 33) as usize)
            % candidates.len();

        let chosen = match target_mode.as_str() {
            "lowboard" => {
                let min_h = candidates.iter().map(|(_, h)| *h).min().unwrap_or(0);
                let tied: Vec<&String> = candidates
                    .iter()
                    .filter(|(_, h)| *h == min_h)
                    .map(|(pk, _)| pk)
                    .collect();
                tied[(self.attack_seq as usize) % tied.len()].clone()
            }
            "highboard" => {
                let max_h = candidates.iter().map(|(_, h)| *h).max().unwrap_or(0);
                let tied: Vec<&String> = candidates
                    .iter()
                    .filter(|(_, h)| *h == max_h)
                    .map(|(pk, _)| pk)
                    .collect();
                tied[(self.attack_seq as usize) % tied.len()].clone()
            }
            "payback" => last_atk
                .filter(|pk| candidates.iter().any(|(c, _)| c == pk))
                .unwrap_or_else(|| candidates[rand_idx].0.clone()),
            "manual" => manual_pk
                .filter(|pk| candidates.iter().any(|(c, _)| c == pk))
                .unwrap_or_else(|| candidates[rand_idx].0.clone()),
            _ => candidates[rand_idx].0.clone(),
        };
        Some(chosen)
    }

    pub fn resolve_target(&self, query: &str) -> Option<String> {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return None;
        }
        for (pk, conn) in &self.peers {
            if pk.to_lowercase().starts_with(&q) || conn.config.callsign.to_lowercase() == q {
                return Some(pk.clone());
            }
        }
        None
    }

    pub fn peer_pubkeys(&self) -> Vec<String> {
        let mut keys: Vec<String> = self.peers.keys().cloned().collect();
        keys.sort();
        keys
    }

    /// Active non-spectator peers participating in commit-reveal & rounds.
    pub fn active_player_pubkeys(&self) -> Vec<String> {
        let mut keys: Vec<String> = self
            .peers
            .iter()
            .filter(|(_, p)| !p.config.spectator)
            .map(|(pk, _)| pk.clone())
            .collect();
        keys.sort();
        keys
    }

    pub fn lobby_players(&self) -> Vec<LobbyPlayer> {
        let mut list: Vec<LobbyPlayer> = self
            .peers
            .iter()
            .map(|(pk, conn)| LobbyPlayer {
                pubkey: pk.clone(),
                config: conn.config.clone(),
            })
            .collect();
        list.sort_by(|a, b| a.pubkey.cmp(&b.pubkey));
        list
    }

    pub fn broadcast_control(&self, msg: &ServerMessage, exclude_pubkey: Option<&str>) {
        for (pk, peer) in &self.peers {
            if exclude_pubkey == Some(pk.as_str()) {
                continue;
            }
            if let Err(mpsc::error::TrySendError::Full(_)) = peer.control_tx.try_send(msg.clone()) {
                debug!(
                    room_id = %self.room_id,
                    pubkey = %short_pk(pk),
                    "control channel full during broadcast; closing stalled peer"
                );
                peer.close_socket();
            }
        }
    }

    pub fn broadcast_input(&self, msg: &ServerMessage, exclude_pubkey: Option<&str>) {
        for (pk, peer) in &self.peers {
            if exclude_pubkey == Some(pk.as_str()) {
                continue;
            }
            if let Err(mpsc::error::TrySendError::Full(_)) = peer.input_tx.try_send(msg.clone()) {
                debug!(
                    room_id = %self.room_id,
                    pubkey = %short_pk(pk),
                    "input channel full during broadcast"
                );
            }
        }
    }

    /// Unified elimination handler for `RoundLost`, kick/ban, and mid-round disconnects.
    /// Returns a `RoundAuditSnapshot` when the round concludes so callers can spawn async auditing
    /// after dropping the room lock.
    pub fn resolve_elimination(
        &mut self,
        eliminated_pk: &str,
        is_disconnect: bool,
        departed_name: Option<&str>,
    ) -> Option<RoundAuditSnapshot> {
        if !self.round_active {
            return None;
        }
        let mut alive_peers: Vec<(String, String)> = self
            .peers
            .iter()
            .filter(|(_, p)| p.alive && !p.config.spectator)
            .map(|(pk, p)| (pk.clone(), p.config.team.clone()))
            .collect();
        alive_peers.sort_by(|a, b| a.0.cmp(&b.0));

        let winning_team: Option<String> = if !alive_peers.is_empty()
            && alive_peers[0].1 != "FFA"
            && !alive_peers[0].1.is_empty()
            && alive_peers.iter().all(|(_, t)| t == &alive_peers[0].1)
        {
            Some(alive_peers[0].1.clone())
        } else {
            None
        };

        if alive_peers.len() > 1 && winning_team.is_none() {
            if self.turn_based_pieces > 0 && self.turn_owner.as_deref() == Some(eliminated_pk) {
                let next_pk = alive_peers
                    .iter()
                    .find(|(pk, _)| pk.as_str() > eliminated_pk)
                    .unwrap_or(&alive_peers[0])
                    .0
                    .clone();
                self.turn_owner = Some(next_pk.clone());
                self.turn_seq = self.turn_seq.wrapping_add(1);
                let seq = self.turn_seq;
                self.broadcast_control(
                    &ServerMessage::TurnChanged {
                        room_id: self.room_id.clone(),
                        active_pubkey: next_pk,
                        turn_seq: seq,
                    },
                    None,
                );
            }
            return None;
        }

        let audit_seed = self.active_seed_hex.take();
        let audit_log: HashMap<String, Vec<(u64, u16, u32)>> =
            std::mem::take(&mut self.round_input_log).into_iter().collect();

        self.round_active = false;
        self.turn_owner = None;
        self.shared_nexus_cells = [0u8; 16];
        self.spectator_credits_spent.clear();
        if is_disconnect {
            self.reset_commit();
        }

        let winner = alive_peers.first().map(|(pk, _)| pk.clone());
        let mut match_winner = None;

        let mut named_teams: HashSet<&str> = HashSet::new();
        let mut ffa_count: usize = 0;
        let mut active_in_room: usize = 0;
        for p in self.peers.values().filter(|p| !p.config.spectator) {
            active_in_room += 1;
            if p.config.team == "FFA" || p.config.team.is_empty() {
                ffa_count += 1;
            } else {
                named_teams.insert(p.config.team.as_str());
            }
        }
        let distinct_teams_in_room = named_teams.len() + ffa_count;
        let forfeit_match =
            is_disconnect || distinct_teams_in_room <= 1 || active_in_room <= 1;

        if let Some(win_team) = winning_team {
            let mut team_members: Vec<String> = self
                .peers
                .iter()
                .filter(|(_, p)| !p.config.spectator && p.config.team == win_team)
                .map(|(pk, _)| pk.clone())
                .collect();
            team_members.sort();
            for member_pk in team_members {
                if forfeit_match {
                    self.scores.insert(member_pk.clone(), self.first_to);
                    if match_winner.is_none() {
                        match_winner = Some(member_pk);
                    }
                } else {
                    let score = self.scores.entry(member_pk.clone()).or_insert(0);
                    *score += 1;
                    if *score >= self.first_to && match_winner.is_none() {
                        match_winner = Some(member_pk);
                    }
                }
            }
            if is_disconnect {
                if let Some(name) = departed_name {
                    self.broadcast_control(
                        &ServerMessage::SystemNotice {
                            room_id: self.room_id.clone(),
                            text: format!("{name} disconnected!"),
                        },
                        None,
                    );
                }
            }
        } else if let Some(ref w) = winner {
            if forfeit_match {
                self.scores.insert(w.clone(), self.first_to);
                match_winner = Some(w.clone());
            } else {
                let score = self.scores.entry(w.clone()).or_insert(0);
                *score += 1;
                if *score >= self.first_to {
                    match_winner = Some(w.clone());
                }
            }
            if is_disconnect {
                if let Some(name) = departed_name {
                    self.broadcast_control(
                        &ServerMessage::SystemNotice {
                            room_id: self.room_id.clone(),
                            text: format!("{name} disconnected!"),
                        },
                        None,
                    );
                }
            }
        }

        let scores = self.scores.clone();
        let ft = self.first_to;
        info!(
            room_id = %self.room_id,
            loser = %short_pk(eliminated_pk),
            winner = winner.as_deref().map(short_pk).unwrap_or("-"),
            match_winner = match_winner.as_deref().map(short_pk).unwrap_or("-"),
            first_to = ft,
            "round ended"
        );
        self.broadcast_control(
            &ServerMessage::RoundEnded {
                room_id: self.room_id.clone(),
                loser_pubkey: eliminated_pk.to_string(),
                winner_pubkey: winner.clone(),
                scores,
                first_to: ft,
                match_winner: match_winner.clone(),
            },
            None,
        );
        if match_winner.is_some() {
            self.scores.clear();
        }
        Some(RoundAuditSnapshot {
            room_id: self.room_id.clone(),
            ruleset_json: self.ruleset_json.clone(),
            seed_hex: audit_seed,
            input_log: audit_log,
            winner_pubkey: winner,
            loser_pubkey: Some(eliminated_pk.to_string()),
            queue_id: self.queue_id.clone(),
        })
    }
}
