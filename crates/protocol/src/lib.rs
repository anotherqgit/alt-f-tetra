pub mod gossip;

pub use gossip::{gossip_signing_payload, GossipEvent, GossipMeshState, SlashingRecord};

use std::collections::BTreeMap;

use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Current wire and signing protocol version.
pub const PROTOCOL_VERSION: u32 = 1;

/// Validates and normalizes a 32-byte (64 hex character) public key to canonical lowercase hex.
pub fn normalize_pubkey_hex(pubkey: &str) -> Result<String, ProtocolError> {
    if pubkey.len() != 64 || !pubkey.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(ProtocolError::InvalidKey(String::from(
            "pubkey must be 64 hex characters",
        )));
    }
    Ok(pubkey.to_ascii_lowercase())
}

/// Generates `num_bytes` of cryptographically secure random data encoded as lowercase hex.
pub fn random_hex(num_bytes: usize) -> String {
    let mut buf = vec![0u8; num_bytes];
    OsRng.fill_bytes(&mut buf);
    hex::encode(buf)
}

#[inline]
pub(crate) fn push_len_prefixed(buf: &mut Vec<u8>, field: &[u8]) {
    buf.extend_from_slice(&(field.len() as u32).to_le_bytes());
    buf.extend_from_slice(field);
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProtocolError {
    InvalidHex(String),
    InvalidKey(String),
    InvalidSignature(String),
    CommitMismatch(String),
    IncompleteHandshake(String),
}

impl std::fmt::Display for ProtocolError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidHex(m) => write!(f, "invalid hex: {m}"),
            Self::InvalidKey(m) => write!(f, "invalid key: {m}"),
            Self::InvalidSignature(m) => write!(f, "invalid signature: {m}"),
            Self::CommitMismatch(m) => write!(f, "commit mismatch: {m}"),
            Self::IncompleteHandshake(m) => write!(f, "incomplete handshake: {m}"),
        }
    }
}

impl std::error::Error for ProtocolError {}

/// Local Ed25519 player identity.
pub struct PlayerIdentity {
    signing_key: SigningKey,
}

impl PlayerIdentity {
    pub fn generate() -> Self {
        let signing_key = SigningKey::generate(&mut OsRng);
        Self { signing_key }
    }

    pub fn from_secret_hex(secret_hex: &str) -> Result<Self, ProtocolError> {
        let bytes = hex::decode(secret_hex)
            .map_err(|e| ProtocolError::InvalidHex(format!("secret key: {e}")))?;
        let arr: [u8; 32] = bytes
            .try_into()
            .map_err(|_| ProtocolError::InvalidKey(String::from("secret key must be 32 bytes")))?;
        Ok(Self {
            signing_key: SigningKey::from_bytes(&arr),
        })
    }

    pub fn secret_hex(&self) -> String {
        hex::encode(self.signing_key.to_bytes())
    }

    pub fn pubkey_hex(&self) -> String {
        hex::encode(self.signing_key.verifying_key().to_bytes())
    }

    pub fn sign_hex(&self, message: &[u8]) -> String {
        let sig = self.signing_key.sign(message);
        hex::encode(sig.to_bytes())
    }
}

/// Verifies an Ed25519 signature (`signature_hex`) over `message` against `pubkey_hex`.
pub fn verify_ed25519(
    pubkey_hex: &str,
    message: &[u8],
    signature_hex: &str,
) -> Result<(), ProtocolError> {
    let pk_bytes = hex::decode(pubkey_hex)
        .map_err(|e| ProtocolError::InvalidHex(format!("pubkey: {e}")))?;
    let pk_arr: [u8; 32] = pk_bytes
        .try_into()
        .map_err(|_| ProtocolError::InvalidKey(String::from("pubkey must be 32 bytes")))?;
    let vk = VerifyingKey::from_bytes(&pk_arr)
        .map_err(|e| ProtocolError::InvalidKey(format!("bad ed25519 pubkey: {e}")))?;

    let sig_bytes = hex::decode(signature_hex)
        .map_err(|e| ProtocolError::InvalidHex(format!("signature: {e}")))?;
    let sig_arr: [u8; 64] = sig_bytes
        .try_into()
        .map_err(|_| ProtocolError::InvalidSignature(String::from("signature must be 64 bytes")))?;
    let sig = Signature::from_bytes(&sig_arr);

    vk.verify(message, &sig)
        .map_err(|e| ProtocolError::InvalidSignature(format!("ed25519 verify failed: {e}")))
}

/// Computes `SHA256(nonce_bytes)` hex digest for commit-reveal.
/// Rejects empty nonces.
pub fn compute_commit_hex(nonce_hex: &str) -> Result<String, ProtocolError> {
    if nonce_hex.is_empty() {
        return Err(ProtocolError::InvalidHex(String::from(
            "nonce must not be empty",
        )));
    }
    let nonce_bytes = hex::decode(nonce_hex)
        .map_err(|e| ProtocolError::InvalidHex(format!("nonce: {e}")))?;
    if nonce_bytes.is_empty() {
        return Err(ProtocolError::InvalidHex(String::from(
            "nonce must not be empty",
        )));
    }
    Ok(hex::encode(Sha256::digest(&nonce_bytes)))
}

/// Verifies that `SHA256(nonce_bytes) == commit_hex`.
pub fn verify_reveal(commit_hex: &str, nonce_hex: &str) -> Result<bool, ProtocolError> {
    if commit_hex.len() != 64 || !commit_hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(ProtocolError::InvalidHex(String::from(
            "commit must be 64 hex characters",
        )));
    }
    let computed = compute_commit_hex(nonce_hex)?;
    Ok(computed.eq_ignore_ascii_case(commit_hex))
}

/// Derives the final 32-byte match seed as `SHA256(sorted_nonces)`.
pub fn derive_match_seed(nonces_hex: &[String]) -> Result<[u8; 32], ProtocolError> {
    if nonces_hex.is_empty() {
        return Err(ProtocolError::IncompleteHandshake(String::from(
            "cannot derive seed from zero nonces",
        )));
    }
    let mut sorted: Vec<String> = nonces_hex.iter().map(|s| s.to_lowercase()).collect();
    sorted.sort();
    let mut hasher = Sha256::new();
    for nonce_hex in &sorted {
        let bytes = hex::decode(nonce_hex)
            .map_err(|e| ProtocolError::InvalidHex(format!("nonce: {e}")))?;
        hasher.update(&bytes);
    }
    Ok(hasher.finalize().into())
}

/// Stateful commit-reveal coordinator for a room.
#[derive(Debug, Clone, Default)]
pub struct CommitRevealSession {
    pub commits: BTreeMap<String, String>,
    pub reveals: BTreeMap<String, String>,
}

impl CommitRevealSession {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn clear(&mut self) {
        self.commits.clear();
        self.reveals.clear();
    }

    pub fn record_commit(
        &mut self,
        pubkey: String,
        commit_hex: String,
    ) -> Result<(), ProtocolError> {
        if commit_hex.len() != 64 || !commit_hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(ProtocolError::InvalidHex(String::from(
                "commit must be 64 hex characters",
            )));
        }
        if !self.reveals.is_empty() {
            return Err(ProtocolError::CommitMismatch(String::from(
                "cannot commit after reveal phase has started",
            )));
        }
        // Prevent seed grinding: once a peer has committed, disallow overwriting commits
        if self.commits.contains_key(&pubkey) {
            return Ok(());
        }
        self.commits.insert(pubkey, commit_hex.to_ascii_lowercase());
        Ok(())
    }

    pub fn all_committed(&self, expected_peers: &[String]) -> bool {
        !expected_peers.is_empty()
            && expected_peers
                .iter()
                .all(|pk| self.commits.contains_key(pk))
    }

    pub fn record_reveal(
        &mut self,
        pubkey: &str,
        nonce_hex: String,
    ) -> Result<(), ProtocolError> {
        let Some(expected_commit) = self.commits.get(pubkey) else {
            return Err(ProtocolError::CommitMismatch(format!(
                "no commit found for peer {pubkey}"
            )));
        };
        if !verify_reveal(expected_commit, &nonce_hex)? {
            return Err(ProtocolError::CommitMismatch(format!(
                "reveal does not match commit for peer {pubkey}"
            )));
        }
        self.reveals
            .insert(pubkey.to_string(), nonce_hex.to_lowercase());
        Ok(())
    }

    pub fn try_finalize(&self, expected_peers: &[String]) -> Result<Option<[u8; 32]>, ProtocolError> {
        if expected_peers.is_empty() {
            return Ok(None);
        }
        for pk in expected_peers {
            if !self.reveals.contains_key(pk) {
                return Ok(None);
            }
        }
        let nonces: Vec<String> = expected_peers
            .iter()
            .filter_map(|pk| self.reveals.get(pk).cloned())
            .collect();
        let seed = derive_match_seed(&nonces)?;
        Ok(Some(seed))
    }
}

/// Canonical length-prefixed signing payloads for wire authentication.
pub fn join_signing_payload(room_id: &str, ruleset_hash: &str) -> Vec<u8> {
    let mut buf = Vec::with_capacity(32 + room_id.len() + ruleset_hash.len());
    buf.extend_from_slice(b"alt-f-tetra:join");
    buf.extend_from_slice(&PROTOCOL_VERSION.to_le_bytes());
    push_len_prefixed(&mut buf, room_id.as_bytes());
    push_len_prefixed(&mut buf, ruleset_hash.as_bytes());
    buf
}

pub fn commit_signing_payload(room_id: &str, commit_hex: &str) -> Vec<u8> {
    let mut buf = Vec::with_capacity(32 + room_id.len() + commit_hex.len());
    buf.extend_from_slice(b"alt-f-tetra:commit");
    buf.extend_from_slice(&PROTOCOL_VERSION.to_le_bytes());
    push_len_prefixed(&mut buf, room_id.as_bytes());
    push_len_prefixed(&mut buf, commit_hex.as_bytes());
    buf
}

pub fn reveal_signing_payload(room_id: &str, nonce_hex: &str) -> Vec<u8> {
    let mut buf = Vec::with_capacity(32 + room_id.len() + nonce_hex.len());
    buf.extend_from_slice(b"alt-f-tetra:reveal");
    buf.extend_from_slice(&PROTOCOL_VERSION.to_le_bytes());
    push_len_prefixed(&mut buf, room_id.as_bytes());
    push_len_prefixed(&mut buf, nonce_hex.as_bytes());
    buf
}

/// Per-player multiplayer lobby configuration (callsign, ready state, team, handicap).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlayerConfig {
    pub callsign: String,
    #[serde(default)]
    pub ready: bool,
    /// Team identifier ("FFA", "A", "B", etc.).
    #[serde(default = "default_team")]
    pub team: String,
    /// Outgoing attack scaling percentage (50..=200, default 100).
    #[serde(default = "default_attack_pct")]
    pub handicap_attack_pct: u16,
    /// Extra garbage delay ticks added for this player (0..=180).
    #[serde(default)]
    pub handicap_garbage_delay_ticks: u32,
    /// Starting garbage lines applied at match start (0..=12).
    #[serde(default)]
    pub start_garbage_lines: u32,
    /// Player UI accent hex color (e.g. "#38bdf8").
    #[serde(default = "default_accent")]
    pub color_accent: String,
    /// Targeting mode for 3+ player lobbies: "random" | "lowboard" | "highboard" | "payback" | "manual".
    #[serde(default = "default_target_mode")]
    pub target_mode: String,
    /// Manual target pubkey when `target_mode == "manual"`.
    #[serde(default)]
    pub manual_target_pubkey: Option<String>,
    /// Spectator mode: watches live boards without participating in rounds.
    #[serde(default)]
    pub spectator: bool,
}

fn default_target_mode() -> String {
    String::from("random")
}

fn default_team() -> String {
    String::from("FFA")
}

fn default_attack_pct() -> u16 {
    100
}

fn default_accent() -> String {
    String::from("#38bdf8")
}

impl Default for PlayerConfig {
    fn default() -> Self {
        Self {
            callsign: String::from("Operator"),
            ready: false,
            team: default_team(),
            handicap_attack_pct: default_attack_pct(),
            handicap_garbage_delay_ticks: 0,
            start_garbage_lines: 0,
            color_accent: default_accent(),
            target_mode: default_target_mode(),
            manual_target_pubkey: None,
            spectator: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LobbyPlayer {
    pub pubkey: String,
    pub config: PlayerConfig,
}

/// Wire messages sent from client -> relay/signaling server.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientMessage {
    JoinRoom {
        room_id: String,
        pubkey: String,
        ruleset_hash: String,
        ruleset_name: String,
        #[serde(default)]
        ruleset_json: Option<String>,
        #[serde(default)]
        signature_hex: Option<String>,
        #[serde(default)]
        player_config: Option<PlayerConfig>,
    },
    UpdatePlayerConfig {
        room_id: String,
        pubkey: String,
        config: PlayerConfig,
    },
    RoomChat {
        room_id: String,
        pubkey: String,
        callsign: String,
        text: String,
    },
    LeaveRoom {
        room_id: String,
    },
    SeedCommit {
        room_id: String,
        pubkey: String,
        commit_hex: String,
        #[serde(default)]
        signature_hex: Option<String>,
    },
    SeedReveal {
        room_id: String,
        pubkey: String,
        nonce_hex: String,
        #[serde(default)]
        signature_hex: Option<String>,
    },
    RtcSignal {
        room_id: String,
        target_pubkey: String,
        signal_type: String,
        payload: serde_json::Value,
    },
    RelayInput {
        room_id: String,
        pubkey: String,
        tick: u64,
        input_bits: u16,
        #[serde(default)]
        state_hash: Option<String>,
        /// Garbage lines queued onto sender's board on this exact tick (keeps opponent mirrors 100% in sync).
        #[serde(default)]
        garbage_queued: u32,
        /// Current stack height for 3+ player lowboard/highboard targeting.
        #[serde(default)]
        board_height: u16,
    },
    RelayAttack {
        room_id: String,
        from_pubkey: String,
        lines: u32,
    },
    /// Updates the room's shared versus ruleset, FT(x), Chess-Turn, & Time Control (host only).
    UpdateRoomRules {
        room_id: String,
        ruleset_hash: String,
        ruleset_name: String,
        ruleset_json: String,
        /// 0 = real-time simultaneous, >0 = 1v1 Chess-Turn (each player places X pieces per turn, 0G).
        turn_based_pieces: u32,
        /// First-to-X round wins target (1..=20, default 3).
        #[serde(default = "default_first_to")]
        first_to: u32,
        /// Time control per player in seconds (0 = unlimited).
        #[serde(default)]
        time_control_secs: u32,
        /// Whether this room is listed in the Public Rooms directory.
        #[serde(default)]
        is_public: bool,
        /// Room topology: "standard" | "raid_boss" | "koth" | "bounty" | "swiss"
        #[serde(default = "default_topology")]
        room_topology: String,
    },
    /// Signals end of a player's turn in Chess-Turn 1v1 mode.
    TurnEnded {
        room_id: String,
        from_pubkey: String,
        #[serde(default)]
        turn_seq: u32,
    },
    /// Signals that the sender topped out or flagged on time in the current multiplayer round.
    RoundLost {
        room_id: String,
    },
    /// Host-only moderation / control command (abort, kick, ban, unban, mute, unmute, host).
    ModCommand {
        room_id: String,
        command: String,
        #[serde(default)]
        target: Option<String>,
    },
    /// Enters a server-side matchmaking queue (defaults to `"casual-1v1"`).
    MatchmakingJoin {
        pubkey: String,
        #[serde(default)]
        player_config: Option<PlayerConfig>,
        #[serde(default)]
        queue_id: Option<String>,
    },
    /// Leaves the server-side Casual 1v1 matchmaking queue.
    MatchmakingCancel {
        pubkey: String,
    },
    /// Host assigns a synced per-player custom ruleset (e.g. Raid Boss 1vN or asymmetric handicap).
    SetPlayerRuleset {
        room_id: String,
        target_pubkey: String,
        ruleset_json: Option<String>,
    },
    /// PvP Electronic Warfare pulse (1=Spoof, 2=Scramble, 3=Trojan).
    RelayEwPulse {
        room_id: String,
        #[serde(default)]
        target_pubkey: Option<String>,
        mode: u8,
        strength: u32,
    },
    /// PvP Chrono-Ripple retroactive past-garbage injection.
    RelayChronoRipple {
        room_id: String,
        #[serde(default)]
        target_pubkey: Option<String>,
        ticks_ago: u64,
        lines: u32,
    },
    /// Shared room-wide 4×4 Nexus tug-of-war stamp.
    SharedNexusStamp {
        room_id: String,
        mx: u8,
        my: u8,
    },
    /// Late-joining spectator requests active round seed + buffered input log for zero-latency catch-up.
    RequestSpectateCatchup {
        room_id: String,
    },
    /// Spectator spends room credits to schedule a synced deterministic mutator at `target_tick`.
    SpectatorMutatorBid {
        room_id: String,
        effect_id: String,
        target_tick: u64,
    },
    /// Compact 500ms P2P shadow input log so the server retains a complete `round_input_log`.
    ShadowInputBatch {
        room_id: String,
        entries: Vec<(u64, u16, u32)>,
    },
    /// Deterministic tactical/mutator command applied on an exact simulation tick.
    RelayCommand {
        room_id: String,
        tick: u64,
        command_json: String,
    },
}

fn default_first_to() -> u32 {
    3
}

fn default_topology() -> String {
    String::from("standard")
}

/// Wire messages sent from relay/signaling server -> client.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMessage {
    RoomState {
        room_id: String,
        host_pubkey: String,
        ruleset_hash: String,
        ruleset_name: String,
        ruleset_json: Option<String>,
        #[serde(default)]
        turn_based_pieces: u32,
        #[serde(default = "default_first_to")]
        first_to: u32,
        #[serde(default)]
        time_control_secs: u32,
        #[serde(default)]
        is_public: bool,
        #[serde(default = "default_topology")]
        room_topology: String,
        #[serde(default)]
        per_player_rulesets: BTreeMap<String, String>,
        #[serde(default)]
        round_active: bool,
        #[serde(default)]
        scores: BTreeMap<String, u32>,
        peers: Vec<String>,
        players: Vec<LobbyPlayer>,
    },
    PeerJoined {
        room_id: String,
        pubkey: String,
        config: PlayerConfig,
    },
    PlayerConfigUpdated {
        room_id: String,
        pubkey: String,
        config: PlayerConfig,
    },
    RoomChat {
        room_id: String,
        pubkey: String,
        callsign: String,
        text: String,
    },
    PeerLeft {
        room_id: String,
        pubkey: String,
    },
    SeedCommitted {
        room_id: String,
        pubkey: String,
        commit_hex: String,
        all_committed: bool,
    },
    SeedAgreed {
        room_id: String,
        seed_hex: String,
        peers: Vec<String>,
    },
    RtcSignal {
        room_id: String,
        from_pubkey: String,
        signal_type: String,
        payload: serde_json::Value,
    },
    RelayInput {
        room_id: String,
        pubkey: String,
        tick: u64,
        input_bits: u16,
        state_hash: Option<String>,
        #[serde(default)]
        garbage_queued: u32,
    },
    RelayAttack {
        room_id: String,
        from_pubkey: String,
        lines: u32,
    },
    RoomRulesUpdated {
        room_id: String,
        ruleset_hash: String,
        ruleset_name: String,
        ruleset_json: String,
        turn_based_pieces: u32,
        first_to: u32,
        time_control_secs: u32,
        #[serde(default)]
        is_public: bool,
        #[serde(default = "default_topology")]
        room_topology: String,
    },
    TurnChanged {
        room_id: String,
        active_pubkey: String,
        turn_seq: u32,
    },
    MatchAborted {
        room_id: String,
        reason: String,
    },
    HostChanged {
        room_id: String,
        host_pubkey: String,
    },
    SystemNotice {
        room_id: String,
        text: String,
    },
    Kicked {
        room_id: String,
        reason: String,
    },
    RoundEnded {
        room_id: String,
        loser_pubkey: String,
        winner_pubkey: Option<String>,
        scores: BTreeMap<String, u32>,
        first_to: u32,
        match_winner: Option<String>,
    },
    PlayerRulesetUpdated {
        room_id: String,
        target_pubkey: String,
        ruleset_json: Option<String>,
    },
    EwPulseReceived {
        room_id: String,
        from_pubkey: String,
        mode: u8,
        strength: u32,
    },
    ChronoRippleReceived {
        room_id: String,
        from_pubkey: String,
        ticks_ago: u64,
        lines: u32,
    },
    SharedNexusUpdated {
        room_id: String,
        cells: Vec<u8>,
        detonated_by: Option<String>,
        bonus_attack: u32,
    },
    SpectateCatchup {
        room_id: String,
        seed_hex: String,
        ruleset_json: Option<String>,
        peer_inputs: BTreeMap<String, Vec<(u64, u16, u32)>>,
        #[serde(default)]
        active_turn_pubkey: Option<String>,
    },
    SpectatorMutatorScheduled {
        room_id: String,
        from_callsign: String,
        effect_id: String,
        target_tick: u64,
    },
    MatchFound {
        room_id: String,
        ruleset_name: String,
        first_to: u32,
    },
    RelayCommand {
        room_id: String,
        from_pubkey: String,
        tick: u64,
        command_json: String,
    },
    MatchReceipt {
        room_id: String,
        receipt_id: String,
        verified: bool,
        ticks: u64,
        summary: String,
        server_signature_hex: String,
    },
    Error {
        message: String,
    },
}

/// Public room summary exposed over `/federation/rooms`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoomSummary {
    pub room_id: String,
    pub ruleset_hash: String,
    pub ruleset_name: String,
    pub player_count: usize,
    pub max_players: usize,
    pub host_server: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FederationRoomsResponse {
    pub server_id: String,
    pub rooms: Vec<RoomSummary>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ed25519_sign_verify_and_reject_tamper() {
        let id = PlayerIdentity::generate();
        let msg = join_signing_payload("room-alpha", "deadbeef");
        let sig = id.sign_hex(&msg);
        assert!(verify_ed25519(&id.pubkey_hex(), &msg, &sig).is_ok());

        let tampered = join_signing_payload("room-beta", "deadbeef");
        assert!(verify_ed25519(&id.pubkey_hex(), &tampered, &sig).is_err());

        // Roundtrip secret key
        let id2 = PlayerIdentity::from_secret_hex(&id.secret_hex()).unwrap();
        assert_eq!(id.pubkey_hex(), id2.pubkey_hex());
    }

    #[test]
    fn commit_reveal_derives_order_independent_seed() {
        let p1 = "peer1".to_string();
        let p2 = "peer2".to_string();
        let n1 = "0102030405060708090a0b0c0d0e0f10".to_string();
        let n2 = "f0e0d0c0b0a090807060504030201000".to_string();
        let c1 = compute_commit_hex(&n1).unwrap();
        let c2 = compute_commit_hex(&n2).unwrap();

        let mut sess = CommitRevealSession::new();
        sess.record_commit(p1.clone(), c1).unwrap();
        sess.record_commit(p2.clone(), c2).unwrap();
        assert!(sess.all_committed(&[p1.clone(), p2.clone()]));

        // Reject invalid commits and empty nonces
        assert!(compute_commit_hex("").is_err());
        assert!(sess.record_commit("peer3".to_string(), "deadbeef".to_string()).is_err());
        assert!(sess.record_commit("peer3".to_string(), "z".repeat(64)).is_err());

        // Tampered reveal must fail
        assert!(sess.record_reveal(&p1, "0000".to_string()).is_err());

        sess.record_reveal(&p1, n1.clone()).unwrap();
        assert!(sess.try_finalize(&[p1.clone(), p2.clone()]).unwrap().is_none());

        sess.record_reveal(&p2, n2.clone()).unwrap();
        let seed_ab = sess.try_finalize(&[p1.clone(), p2.clone()]).unwrap().unwrap();
        let seed_ba = derive_match_seed(&[n2, n1]).unwrap();
        assert_eq!(seed_ab, seed_ba);
    }

    #[test]
    fn join_signing_payload_prevents_delimiter_injection() {
        let p1 = join_signing_payload("room:a", "b");
        let p2 = join_signing_payload("room", "a:b");
        assert_ne!(p1, p2);
    }

    #[test]
    fn commit_reveal_rejects_commit_after_reveal_started() {
        let p1 = "peer1".to_string();
        let p2 = "peer2".to_string();
        let n1 = "0102030405060708090a0b0c0d0e0f10".to_string();
        let n2 = "f0e0d0c0b0a090807060504030201000".to_string();
        let c1 = compute_commit_hex(&n1).unwrap();
        let c2 = compute_commit_hex(&n2).unwrap();

        let mut sess = CommitRevealSession::new();
        sess.record_commit(p1.clone(), c1).unwrap();
        sess.record_reveal(&p1, n1).unwrap();

        let err = sess.record_commit(p2, c2).unwrap_err();
        assert!(matches!(err, ProtocolError::CommitMismatch(_)));
    }
}
