use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::Instant;

use alt_f_tetra_protocol::{
    normalize_pubkey_hex, CommitRevealSession, LobbyPlayer, PlayerConfig, ServerMessage,
};
use tokio::sync::{mpsc, watch};
use tracing::{debug, info};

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
    pub spectator_credits: u32,
    pub last_ew_pulse: Option<Instant>,
    pub last_chrono_ripple: Option<Instant>,
    pub last_nexus_stamp: Option<Instant>,
}

impl PeerConn {
    #[inline]
    pub fn send_control(&self, msg: ServerMessage) {
        try_send_msg(&self.control_tx, msg);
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
    pub turn_based_pieces: u32,
    pub first_to: u32,
    pub time_control_secs: u32,
    pub is_public: bool,
    pub room_topology: String,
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
    pub commit_reveal: CommitRevealSession,
    /// True once the room host has initiated commit-reveal.
    pub commit_started: bool,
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
        Self {
            room_id,
            host_pubkey,
            ruleset_hash,
            ruleset_name,
            ruleset_json,
            turn_based_pieces: 0,
            first_to: if is_casual { 5 } else { 3 },
            time_control_secs: 0,
            is_public: false,
            room_topology: String::from("standard"),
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
            commit_reveal: CommitRevealSession::new(),
            commit_started: false,
        }
    }

    /// Pre-creates a Casual 1v1 FT5 room for an atomic matchmaking pair.
    pub fn new_casual_match(room_id: String, host_pubkey: String) -> Self {
        let mut room = Self::new(
            room_id,
            host_pubkey,
            String::from("standard-modern"),
            String::from("Standard Modern"),
            None,
        );
        room.first_to = 5;
        room.max_players = 2;
        room
    }

    pub fn reset_commit(&mut self) {
        self.commit_reveal.clear();
        self.commit_started = false;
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
                    "control channel full during broadcast"
                );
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
    pub fn resolve_elimination(
        &mut self,
        eliminated_pk: &str,
        is_disconnect: bool,
        departed_name: Option<&str>,
    ) {
        if !self.round_active {
            return;
        }
        let mut alive_peers: Vec<(String, String)> = self
            .peers
            .iter()
            .filter(|(_, p)| p.alive && !p.config.spectator)
            .map(|(pk, p)| (pk.clone(), p.config.team.clone()))
            .collect();
        alive_peers.sort_by(|a, b| a.0.cmp(&b.0));

        let single_team_remains = alive_peers.len() > 1
            && alive_peers[0].1 != "FFA"
            && !alive_peers[0].1.is_empty()
            && alive_peers.iter().all(|(_, t)| t == &alive_peers[0].1);

        if alive_peers.len() > 1 && !single_team_remains {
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
            return;
        }

        self.round_active = false;
        self.turn_owner = None;
        self.active_seed_hex = None;
        self.round_input_log.clear();
        self.shared_nexus_cells = [0u8; 16];
        if is_disconnect {
            self.reset_commit();
        }

        let winner = alive_peers.first().map(|(pk, _)| pk.clone());
        let mut match_winner = None;
        let active_in_room = self
            .peers
            .values()
            .filter(|p| !p.config.spectator)
            .count();

        if single_team_remains {
            let win_team = alive_peers[0].1.clone();
            let mut team_members: Vec<String> = self
                .peers
                .iter()
                .filter(|(_, p)| !p.config.spectator && p.config.team == win_team)
                .map(|(pk, _)| pk.clone())
                .collect();
            team_members.sort();
            for member_pk in team_members {
                let score = self.scores.entry(member_pk.clone()).or_insert(0);
                *score += 1;
                if *score >= self.first_to && match_winner.is_none() {
                    match_winner = Some(member_pk);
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
            if is_disconnect && active_in_room <= 1 {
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
                winner_pubkey: winner,
                scores,
                first_to: ft,
                match_winner: match_winner.clone(),
            },
            None,
        );
        if match_winner.is_some() {
            self.scores.clear();
        }
    }
}
