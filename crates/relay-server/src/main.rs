use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::env;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, State};
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use alt_f_tetra_protocol::{
    commit_signing_payload, join_signing_payload, reveal_signing_payload, verify_ed25519,
    ClientMessage, CommitRevealSession, FederationRoomsResponse, LobbyPlayer, PlayerConfig,
    RoomSummary, ServerMessage,
};
use tokio::sync::{mpsc, RwLock};
use tower_http::cors::{Any, CorsLayer};
use tower_http::trace::TraceLayer;
use tracing::{debug, info, warn};
use tracing_subscriber::EnvFilter;

/// Bounded per-peer outbound channel (backpressure protection: slow peers never block a room).
type Tx = mpsc::Sender<ServerMessage>;

#[inline]
fn short_pk(pk: &str) -> &str {
    match pk.char_indices().nth(12) {
        Some((idx, _)) => &pk[..idx],
        None => pk,
    }
}

#[inline]
fn try_send_msg(tx: &Tx, msg: ServerMessage) {
    if let Err(mpsc::error::TrySendError::Full(_)) = tx.try_send(msg) {
        debug!("outbound peer channel full; dropping message");
    }
}

struct MatchmakingTicket {
    pubkey: String,
    tx: Tx,
    _config: PlayerConfig,
}

struct PeerConn {
    tx: Tx,
    config: PlayerConfig,
    board_height: u16,
    last_attacker: Option<String>,
    alive: bool,
}

struct Room {
    room_id: String,
    host_pubkey: String,
    ruleset_hash: String,
    ruleset_name: String,
    ruleset_json: Option<String>,
    turn_based_pieces: u32,
    first_to: u32,
    time_control_secs: u32,
    is_public: bool,
    room_topology: String,
    per_player_rulesets: BTreeMap<String, String>,
    shared_nexus_cells: [u8; 16],
    active_seed_hex: Option<String>,
    round_input_log: BTreeMap<String, Vec<(u64, u16, u32)>>,
    attack_seq: u64,
    scores: BTreeMap<String, u32>,
    round_active: bool,
    round_number: u32,
    turn_owner: Option<String>,
    turn_seq: u32,
    banned: HashSet<String>,
    muted: HashSet<String>,
    max_players: usize,
    peers: HashMap<String, PeerConn>,
    commit_reveal: CommitRevealSession,
    /// True once the room host has initiated commit-reveal (allows non-host players/bots to commit even when host is spectating!).
    commit_started: bool,
}

impl Room {
    fn reset_commit(&mut self) {
        self.commit_reveal.clear();
        self.commit_started = false;
    }
    fn resolve_target(&self, query: &str) -> Option<String> {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return None;
        }
        // Match by exact/prefix pubkey or case-insensitive callsign
        for (pk, conn) in &self.peers {
            if pk.to_lowercase().starts_with(&q) || conn.config.callsign.to_lowercase() == q {
                return Some(pk.clone());
            }
        }
        None
    }
    fn peer_pubkeys(&self) -> Vec<String> {
        let mut keys: Vec<String> = self.peers.keys().cloned().collect();
        keys.sort();
        keys
    }

    /// Active non-spectator peers participating in commit-reveal & rounds.
    fn active_player_pubkeys(&self) -> Vec<String> {
        let mut keys: Vec<String> = self
            .peers
            .iter()
            .filter(|(_, p)| !p.config.spectator)
            .map(|(pk, _)| pk.clone())
            .collect();
        keys.sort();
        keys
    }

    fn lobby_players(&self) -> Vec<LobbyPlayer> {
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

    fn broadcast(&self, msg: &ServerMessage, exclude_pubkey: Option<&str>) {
        for (pk, peer) in &self.peers {
            if exclude_pubkey == Some(pk.as_str()) {
                continue;
            }
            if let Err(mpsc::error::TrySendError::Full(_)) = peer.tx.try_send(msg.clone()) {
                debug!(room_id = %self.room_id, pubkey = %short_pk(pk), "outbound peer channel full during broadcast");
            }
        }
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct FrontierBountyRecord {
    seed_code: String,
    world_name: String,
    discoverer: String,
    epoch: u32,
    law_summary: String,
    attempts: u32,
    clears: u32,
    upvotes: u32,
    best_ticks: u64,
    zk_receipt_hash: String,
}

#[derive(Debug, serde::Deserialize)]
struct PublishFrontierReq {
    seed_code: String,
    world_name: String,
    discoverer: String,
    epoch: u32,
    law_summary: String,
    cleared: bool,
    ticks: u64,
    zk_receipt_hash: String,
}

#[derive(Debug, serde::Deserialize)]
struct UpvoteFrontierReq {
    seed_code: String,
}

struct AppState {
    server_id: String,
    rooms: RwLock<HashMap<String, Room>>,
    federated_rooms: RwLock<HashMap<String, Vec<RoomSummary>>>,
    matchmaking_queue: RwLock<VecDeque<MatchmakingTicket>>,
    frontier_bounties: RwLock<HashMap<String, FrontierBountyRecord>>,
    peer_urls: Vec<String>,
    active_ws: AtomicU64,
    relayed_frames: AtomicU64,
    mm_seq: AtomicU64,
}

impl AppState {
    fn new(server_id: String, peer_urls: Vec<String>) -> Self {
        Self {
            server_id,
            rooms: RwLock::new(HashMap::new()),
            federated_rooms: RwLock::new(HashMap::new()),
            matchmaking_queue: RwLock::new(VecDeque::new()),
            frontier_bounties: RwLock::new(HashMap::new()),
            peer_urls,
            active_ws: AtomicU64::new(0),
            relayed_frames: AtomicU64::new(0),
            mm_seq: AtomicU64::new(1),
        }
    }
}

async fn metrics_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let rooms_count = state.rooms.read().await.len();
    let mm_count = state.matchmaking_queue.read().await.len();
    let ws_count = state.active_ws.load(Ordering::Relaxed);
    let frames = state.relayed_frames.load(Ordering::Relaxed);
    format!(
        "# TYPE alt_f_tetra_active_rooms gauge\nalt_f_tetra_active_rooms {rooms_count}\n\
         # TYPE alt_f_tetra_active_ws_connections gauge\nalt_f_tetra_active_ws_connections {ws_count}\n\
         # TYPE alt_f_tetra_matchmaking_queue gauge\nalt_f_tetra_matchmaking_queue {mm_count}\n\
         # TYPE alt_f_tetra_relayed_frames_total counter\nalt_f_tetra_relayed_frames_total {frames}\n"
    )
}

fn build_router(state: Arc<AppState>) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    Router::new()
        .route("/", get(health_handler))
        .route("/health", get(health_handler))
        .route("/metrics", get(metrics_handler))
        .route("/rooms/public", get(federation_rooms_handler))
        .route("/federation/rooms", get(federation_rooms_handler))
        .route("/api/frontier", get(list_frontier_bounties_handler).post(publish_frontier_bounty_handler))
        .route("/api/frontier/upvote", axum::routing::post(upvote_frontier_bounty_handler))
        .route("/ws", get(ws_handler))
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .with_state(state)
}

async fn health_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let local_rooms = state.rooms.read().await.len();
    let bounties = state.frontier_bounties.read().await.len();
    Json(serde_json::json!({
        "status": "ok",
        "server_id": state.server_id,
        "local_rooms": local_rooms,
        "frontier_bounties": bounties,
        "peer_servers": state.peer_urls.len(),
    }))
}

fn memetic_rank_score(r: &FrontierBountyRecord) -> i64 {
    let clear_pct = if r.attempts > 0 { (r.clears * 100) / r.attempts } else { 50 };
    let sweet_spot_bonus = if (15..=60).contains(&clear_pct) { 10 } else { 2 };
    (r.upvotes as i64) * 3 + sweet_spot_bonus + (r.attempts.min(20) as i64)
}

async fn list_frontier_bounties_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let mut list: Vec<FrontierBountyRecord> = state.frontier_bounties.read().await.values().cloned().collect();
    list.sort_by(|a, b| memetic_rank_score(b).cmp(&memetic_rank_score(a)));
    list.truncate(40);
    Json(list)
}

async fn publish_frontier_bounty_handler(
    State(state): State<Arc<AppState>>,
    Json(req): Json<PublishFrontierReq>,
) -> impl IntoResponse {
    let key = req.seed_code.trim().to_uppercase();
    if key.is_empty() || key.len() > 48 {
        warn!(seed_code = %req.seed_code, "rejected frontier bounty with invalid seed_code");
        return Json(serde_json::json!({ "ok": false, "error": "invalid seed_code" }));
    }
    let mut guard = state.frontier_bounties.write().await;
    let entry = guard.entry(key.clone()).or_insert_with(|| FrontierBountyRecord {
        seed_code: key.clone(),
        world_name: req.world_name.chars().take(32).collect(),
        discoverer: req.discoverer.chars().take(24).collect(),
        epoch: req.epoch.clamp(1, 999),
        law_summary: req.law_summary.chars().take(160).collect(),
        attempts: 0,
        clears: 0,
        upvotes: 0,
        best_ticks: 0,
        zk_receipt_hash: req.zk_receipt_hash.chars().take(64).collect(),
    });
    entry.attempts = entry.attempts.saturating_add(1);
    if req.cleared {
        entry.clears = entry.clears.saturating_add(1);
        if entry.best_ticks == 0 || (req.ticks > 0 && req.ticks < entry.best_ticks) {
            entry.best_ticks = req.ticks;
        }
    }
    info!(
        seed_code = %entry.seed_code,
        world_name = %entry.world_name,
        discoverer = %entry.discoverer,
        cleared = req.cleared,
        attempts = entry.attempts,
        clears = entry.clears,
        "frontier bounty updated"
    );
    Json(serde_json::json!({ "ok": true, "bounty": entry.clone() }))
}

async fn upvote_frontier_bounty_handler(
    State(state): State<Arc<AppState>>,
    Json(req): Json<UpvoteFrontierReq>,
) -> impl IntoResponse {
    let key = req.seed_code.trim().to_uppercase();
    let mut guard = state.frontier_bounties.write().await;
    if let Some(entry) = guard.get_mut(&key) {
        entry.upvotes = entry.upvotes.saturating_add(1);
        debug!(seed_code = %key, upvotes = entry.upvotes, "frontier bounty upvoted");
        return Json(serde_json::json!({ "ok": true, "upvotes": entry.upvotes }));
    }
    debug!(seed_code = %key, "frontier bounty upvote for unknown seed_code");
    Json(serde_json::json!({ "ok": false, "error": "not found" }))
}

async fn federation_rooms_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let mut rooms: Vec<RoomSummary> = {
        let guard = state.rooms.read().await;
        guard
            .values()
            .filter(|r| r.is_public)
            .map(|r| RoomSummary {
                room_id: r.room_id.clone(),
                ruleset_hash: r.ruleset_hash.clone(),
                ruleset_name: r.ruleset_name.clone(),
                player_count: r.peers.len(),
                max_players: r.max_players,
                host_server: state.server_id.clone(),
            })
            .collect()
    };

    // Merge gossipped rooms from peer servers
    {
        let fed = state.federated_rooms.read().await;
        for peer_rooms in fed.values() {
            rooms.extend(peer_rooms.iter().cloned());
        }
    }

    Json(FederationRoomsResponse {
        server_id: state.server_id.clone(),
        rooms,
    })
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    ConnectInfo(peer_addr): ConnectInfo<SocketAddr>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state, peer_addr))
}

async fn handle_socket(socket: WebSocket, state: Arc<AppState>, peer_addr: SocketAddr) {
    let active = state.active_ws.fetch_add(1, Ordering::Relaxed) + 1;
    info!(%peer_addr, active_ws = active, "websocket connected");
    let (mut ws_tx, mut ws_rx) = socket.split();
    // Bounded channel (256 frames) prevents slow clients from causing unbounded memory growth
    let (tx, mut rx) = mpsc::channel::<ServerMessage>(256);

    let writer = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            if let Ok(text) = serde_json::to_string(&msg) {
                if ws_tx.send(Message::Text(text)).await.is_err() {
                    break;
                }
            }
        }
    });

    let mut current_room: Option<String> = None;
    let mut current_pubkey: Option<String> = None;
    // Token-bucket rate limiter (up to 300 frames/sec burst for 240Hz play, protects against floods)
    let mut bucket_tokens: f64 = 300.0;
    let mut last_refill = Instant::now();
    let mut rate_limit_warned = false;

    while let Some(Ok(frame)) = ws_rx.next().await {
        let now = Instant::now();
        let elapsed = now.duration_since(last_refill).as_secs_f64();
        last_refill = now;
        bucket_tokens = (bucket_tokens + elapsed * 300.0).min(300.0);
        if bucket_tokens < 1.0 {
            if !rate_limit_warned {
                warn!(
                    %peer_addr,
                    room_id = current_room.as_deref().unwrap_or("-"),
                    pubkey = current_pubkey.as_deref().map(short_pk).unwrap_or("-"),
                    "rate limit exceeded; dropping frames"
                );
                rate_limit_warned = true;
            }
            continue;
        }
        if rate_limit_warned && bucket_tokens >= 60.0 {
            rate_limit_warned = false;
        }
        bucket_tokens -= 1.0;

        // Compact 7-byte Binary WebSocket Input Frame fast path: [tick_u32_le, bits_u16_le, garbage_u8]
        let text = match frame {
            Message::Text(t) => t,
            Message::Binary(bin) => {
                if bin.len() >= 7 {
                    if let (Some(rid), Some(pk)) = (&current_room, &current_pubkey) {
                        let tick = u32::from_le_bytes([bin[0], bin[1], bin[2], bin[3]]) as u64;
                        let input_bits = u16::from_le_bytes([bin[4], bin[5]]);
                        let garbage_queued = (bin[6] as u32).min(24);
                        let mut rooms = state.rooms.write().await;
                        if let Some(room) = rooms.get_mut(rid) {
                            let valid = room.round_active
                                && room
                                    .peers
                                    .get(pk)
                                    .map(|p| p.alive && !p.config.spectator)
                                    .unwrap_or(false);
                            if valid {
                                state.relayed_frames.fetch_add(1, Ordering::Relaxed);
                                let log_entry = room.round_input_log.entry(pk.clone()).or_default();
                                if log_entry.len() < 18_000 {
                                    log_entry.push((tick, input_bits, garbage_queued));
                                }
                                room.broadcast(
                                    &ServerMessage::RelayInput {
                                        room_id: rid.clone(),
                                        pubkey: pk.clone(),
                                        tick,
                                        input_bits,
                                        state_hash: None,
                                        garbage_queued,
                                    },
                                    Some(pk.as_str()),
                                );
                            }
                        }
                    }
                }
                continue;
            }
            Message::Close(_) => break,
            _ => continue,
        };

        let client_msg: ClientMessage = match serde_json::from_str(&text) {
            Ok(m) => m,
            Err(e) => {
                warn!(%peer_addr, error = %e, "invalid client message json");
                try_send_msg(&tx, ServerMessage::Error {
                    message: format!("invalid message json: {e}"),
                });
                continue;
            }
        };

        match client_msg {
            ClientMessage::JoinRoom {
                room_id,
                pubkey,
                ruleset_hash,
                ruleset_name,
                ruleset_json,
                signature_hex,
                player_config,
            } => {
                if room_id.is_empty() || room_id.len() > 64 {
                    warn!(%peer_addr, pubkey = %short_pk(&pubkey), "join rejected: invalid room ID length");
                    let _ = tx.try_send(ServerMessage::Error {
                        message: String::from("Invalid room ID length."),
                    });
                    continue;
                }
                if ruleset_json.as_ref().map(|s| s.len()).unwrap_or(0) > 262_144 {
                    warn!(%peer_addr, %room_id, pubkey = %short_pk(&pubkey), "join rejected: ruleset JSON exceeds 256 KiB");
                    let _ = tx.try_send(ServerMessage::Error {
                        message: String::from("Ruleset JSON exceeds 256 KiB limit."),
                    });
                    continue;
                }
                if let Some(sig) = &signature_hex {
                    let payload = join_signing_payload(&room_id, &ruleset_hash);
                    if let Err(e) = verify_ed25519(&pubkey, &payload, sig) {
                        warn!(%peer_addr, %room_id, pubkey = %short_pk(&pubkey), error = %e, "join signature rejected");
                        let _ = tx.try_send(ServerMessage::Error {
                            message: format!("join signature rejected: {e}"),
                        });
                        continue;
                    }
                }

                // Leave previous room if any
                if let (Some(prev_r), Some(prev_pk)) = (current_room.take(), current_pubkey.take()) {
                    leave_room(&state, &prev_r, &prev_pk).await;
                }

                let mut cfg = player_config.unwrap_or_default();
                cfg.callsign = cfg.callsign.trim().chars().take(32).collect();
                if cfg.callsign.is_empty() {
                    cfg.callsign = String::from("Player");
                }
                cfg.handicap_attack_pct = cfg.handicap_attack_pct.clamp(50, 200);
                cfg.handicap_garbage_delay_ticks = cfg.handicap_garbage_delay_ticks.min(180);
                cfg.start_garbage_lines = cfg.start_garbage_lines.min(12);

                let mut rooms = state.rooms.write().await;
                if let Some(existing) = rooms.get(&room_id) {
                    if existing.banned.contains(&pubkey) {
                        warn!(%peer_addr, %room_id, pubkey = %short_pk(&pubkey), "join rejected: peer is banned");
                        let _ = tx.try_send(ServerMessage::Kicked {
                            room_id,
                            reason: String::from("You are banned from this room."),
                        });
                        continue;
                    }
                    if existing.peers.contains_key(&pubkey) && signature_hex.is_none() {
                        warn!(%peer_addr, %room_id, pubkey = %short_pk(&pubkey), "join rejected: pubkey already active without signature");
                        let _ = tx.try_send(ServerMessage::Error {
                            message: String::from("Pubkey already active in room (signature required)."),
                        });
                        continue;
                    }
                    if !existing.peers.contains_key(&pubkey)
                        && existing.peers.len() >= existing.max_players
                    {
                        warn!(%peer_addr, %room_id, pubkey = %short_pk(&pubkey), max_players = existing.max_players, "join rejected: room full");
                        let _ = tx.try_send(ServerMessage::Error {
                            message: String::from("Room is full."),
                        });
                        continue;
                    }
                }
                let created_room = !rooms.contains_key(&room_id);
                let room = rooms.entry(room_id.clone()).or_insert_with(|| Room {
                    room_id: room_id.clone(),
                    host_pubkey: pubkey.clone(),
                    ruleset_hash: ruleset_hash.clone(),
                    ruleset_name: ruleset_name.clone(),
                    ruleset_json: ruleset_json.clone(),
                    turn_based_pieces: 0,
                    first_to: 3,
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
                    max_players: if room_id.starts_with("CASUAL-") { 2 } else { 32 },
                    peers: HashMap::new(),
                    commit_reveal: CommitRevealSession::new(),
                    commit_started: false,
                });

                let join_alive = !room.round_active && !cfg.spectator;
                room.peers.insert(
                    pubkey.clone(),
                    PeerConn {
                        tx: tx.clone(),
                        config: cfg.clone(),
                        board_height: 0,
                        last_attacker: None,
                        alive: join_alive,
                    },
                );
                if !room.round_active {
                    room.reset_commit();
                }

                if created_room {
                    info!(
                        %room_id,
                        host = %short_pk(&pubkey),
                        callsign = %cfg.callsign,
                        ruleset = %room.ruleset_name,
                        "room created"
                    );
                } else {
                    info!(
                        %room_id,
                        pubkey = %short_pk(&pubkey),
                        callsign = %cfg.callsign,
                        spectator = cfg.spectator,
                        peer_count = room.peers.len(),
                        "peer joined room"
                    );
                }

                let peers = room.peer_pubkeys();
                let players = room.lobby_players();
                let _ = tx.try_send(ServerMessage::RoomState {
                    room_id: room.room_id.clone(),
                    host_pubkey: room.host_pubkey.clone(),
                    ruleset_hash: room.ruleset_hash.clone(),
                    ruleset_name: room.ruleset_name.clone(),
                    ruleset_json: room.ruleset_json.clone(),
                    turn_based_pieces: room.turn_based_pieces,
                    first_to: room.first_to,
                    time_control_secs: room.time_control_secs,
                    is_public: room.is_public,
                    room_topology: room.room_topology.clone(),
                    per_player_rulesets: room.per_player_rulesets.clone(),
                    round_active: room.round_active,
                    scores: room.scores.clone(),
                    peers,
                    players,
                });

                room.broadcast(
                    &ServerMessage::PeerJoined {
                        room_id: room.room_id.clone(),
                        pubkey: pubkey.clone(),
                        config: cfg,
                    },
                    Some(&pubkey),
                );

                current_room = Some(room_id);
                current_pubkey = Some(pubkey);
            }

            ClientMessage::UpdatePlayerConfig {
                room_id,
                pubkey: _,
                mut config,
            } => {
                // Anti-spoof: always use the connection's authenticated pubkey
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                config.handicap_attack_pct = config.handicap_attack_pct.clamp(50, 200);
                config.handicap_garbage_delay_ticks = config.handicap_garbage_delay_ticks.min(180);
                config.start_garbage_lines = config.start_garbage_lines.min(12);
                let mut rooms = state.rooms.write().await;
                if let Some(room) = rooms.get_mut(&room_id) {
                    let mut reset_needed = false;
                    if let Some(peer) = room.peers.get_mut(&auth_pk) {
                        // Prevent mid-round spectator toggle from soft-locking round end
                        if room.round_active {
                            config.spectator = peer.config.spectator;
                        } else if peer.config.spectator != config.spectator {
                            reset_needed = true;
                        }
                        peer.config = config.clone();
                    }
                    if reset_needed {
                        room.reset_commit();
                    }
                    if room.peers.contains_key(&auth_pk) {
                        room.broadcast(
                            &ServerMessage::PlayerConfigUpdated {
                                room_id,
                                pubkey: auth_pk,
                                config,
                            },
                            None,
                        );
                    }
                }
            }

            ClientMessage::RoomChat {
                room_id,
                pubkey: _,
                callsign: _,
                text,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                let trimmed = text.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let clipped: String = trimmed.chars().take(240).collect();
                let rooms = state.rooms.read().await;
                if let Some(room) = rooms.get(&room_id) {
                    let Some(peer) = room.peers.get(&auth_pk) else {
                        continue;
                    };
                    if room.muted.contains(&auth_pk) {
                        let _ = tx.try_send(ServerMessage::SystemNotice {
                            room_id,
                            text: String::from("You are muted in this room."),
                        });
                        continue;
                    }
                    let auth_callsign = peer.config.callsign.clone();
                    room.broadcast(
                        &ServerMessage::RoomChat {
                            room_id,
                            pubkey: auth_pk,
                            callsign: auth_callsign,
                            text: clipped,
                        },
                        None,
                    );
                }
            }

            ClientMessage::LeaveRoom { room_id: _ } => {
                if let (Some(rid), Some(pk)) = (current_room.take(), current_pubkey.take()) {
                    leave_room(&state, &rid, &pk).await;
                }
            }

            ClientMessage::SeedCommit {
                room_id,
                pubkey: _,
                commit_hex,
                signature_hex,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                if let Some(sig) = &signature_hex {
                    let payload = commit_signing_payload(&room_id, &commit_hex);
                    if let Err(e) = verify_ed25519(&auth_pk, &payload, sig) {
                        warn!(%room_id, pubkey = %short_pk(&auth_pk), error = %e, "seed commit signature rejected");
                        let _ = tx.try_send(ServerMessage::Error {
                            message: format!("commit signature rejected: {e}"),
                        });
                        continue;
                    }
                }
                let mut rooms = state.rooms.write().await;
                if let Some(room) = rooms.get_mut(&room_id) {
                    if room.round_active {
                        continue;
                    }
                    let expected = room.active_player_pubkeys();
                    if expected.is_empty() {
                        let _ = tx.try_send(ServerMessage::SystemNotice {
                            room_id,
                            text: String::from("Need at least 1 active (non-spectator) player to start."),
                        });
                        continue;
                    }
                    // Only the room host may initiate a fresh match start
                    if !room.commit_started && auth_pk != room.host_pubkey {
                        let _ = tx.try_send(ServerMessage::SystemNotice {
                            room_id,
                            text: String::from("Only the host can start the match."),
                        });
                        continue;
                    }
                    room.commit_started = true;
                    // If the host is spectating, do not record their nonce in commits,
                    // but still broadcast SeedCommitted so all active players auto-commit!
                    if expected.contains(&auth_pk) {
                        room.commit_reveal
                            .record_commit(auth_pk.clone(), commit_hex.clone());
                    }
                    let all_committed = room.commit_reveal.all_committed(&expected);
                    debug!(%room_id, pubkey = %short_pk(&auth_pk), all_committed, "seed committed");
                    room.broadcast(
                        &ServerMessage::SeedCommitted {
                            room_id: room_id.clone(),
                            pubkey: auth_pk,
                            commit_hex,
                            all_committed,
                        },
                        None,
                    );
                }
            }

            ClientMessage::SeedReveal {
                room_id,
                pubkey: _,
                nonce_hex,
                signature_hex,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                if let Some(sig) = &signature_hex {
                    let payload = reveal_signing_payload(&room_id, &nonce_hex);
                    if let Err(e) = verify_ed25519(&auth_pk, &payload, sig) {
                        warn!(%room_id, pubkey = %short_pk(&auth_pk), error = %e, "seed reveal signature rejected");
                        let _ = tx.try_send(ServerMessage::Error {
                            message: format!("reveal signature rejected: {e}"),
                        });
                        continue;
                    }
                }
                let mut rooms = state.rooms.write().await;
                if let Some(room) = rooms.get_mut(&room_id) {
                    let expected = room.active_player_pubkeys();
                    if !expected.contains(&auth_pk) {
                        continue;
                    }
                    if let Err(e) = room.commit_reveal.record_reveal(&auth_pk, nonce_hex) {
                        warn!(%room_id, pubkey = %short_pk(&auth_pk), error = %e, "seed reveal mismatch");
                        let _ = tx.try_send(ServerMessage::Error {
                            message: format!("seed reveal error: {e}"),
                        });
                        continue;
                    }
                    let expected = room.active_player_pubkeys();
                    match room.commit_reveal.try_finalize(&expected) {
                        Ok(Some(seed)) => {
                            let seed_hex = hex::encode(seed);
                            room.round_active = true;
                            room.round_number = room.round_number.wrapping_add(1);
                            room.turn_seq = 0;
                            room.active_seed_hex = Some(seed_hex.clone());
                            room.round_input_log.clear();
                            room.shared_nexus_cells = [0u8; 16];
                            for peer in room.peers.values_mut() {
                                peer.alive = !peer.config.spectator;
                                peer.board_height = 0;
                                peer.last_attacker = None;
                            }
                            for pk in &expected {
                                room.scores.entry(pk.clone()).or_insert(0);
                            }
                            // Alternate starting player each round in Chess-Turn mode
                            let starter = if !expected.is_empty() {
                                Some(expected[(room.round_number as usize) % expected.len()].clone())
                            } else {
                                None
                            };
                            room.turn_owner = starter.clone();
                            info!(
                                %room_id,
                                round = room.round_number,
                                players = expected.len(),
                                seed = %short_pk(&seed_hex),
                                "round started (seed agreed)"
                            );
                            room.broadcast(
                                &ServerMessage::SeedAgreed {
                                    room_id: room_id.clone(),
                                    seed_hex,
                                    peers: expected,
                                },
                                None,
                            );
                            if room.turn_based_pieces > 0 {
                                if let Some(active_pk) = starter {
                                    room.broadcast(
                                        &ServerMessage::TurnChanged {
                                            room_id: room_id.clone(),
                                            active_pubkey: active_pk,
                                            turn_seq: 0,
                                        },
                                        None,
                                    );
                                }
                            }
                            room.reset_commit();
                        }
                        Ok(None) => {
                            debug!(%room_id, pubkey = %short_pk(&auth_pk), "seed reveal recorded; awaiting peers");
                        }
                        Err(e) => {
                            warn!(%room_id, pubkey = %short_pk(&auth_pk), error = %e, "seed finalize error");
                            let _ = tx.try_send(ServerMessage::Error {
                                message: format!("seed finalize error: {e}"),
                            });
                        }
                    }
                }
            }

            ClientMessage::RtcSignal {
                room_id,
                target_pubkey,
                signal_type,
                payload,
            } => {
                let Some(from_pk) = current_pubkey.clone() else {
                    continue;
                };
                let rooms = state.rooms.read().await;
                if let Some(room) = rooms.get(&room_id) {
                    if let Some(target) = room.peers.get(&target_pubkey) {
                        let _ = target.tx.try_send(ServerMessage::RtcSignal {
                            room_id,
                            from_pubkey: from_pk,
                            signal_type,
                            payload,
                        });
                    }
                }
            }

            ClientMessage::RelayInput {
                room_id,
                pubkey: _,
                tick,
                input_bits,
                state_hash,
                garbage_queued,
                board_height,
            } => {
                // Anti-spoof: bind input stream to authenticated connection pubkey & active room
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                let mut rooms = state.rooms.write().await;
                if let Some(room) = rooms.get_mut(&room_id) {
                    if !room.round_active {
                        continue;
                    }
                    if let Some(p) = room.peers.get_mut(&auth_pk) {
                        if !p.alive || p.config.spectator {
                            continue;
                        }
                        p.board_height = board_height;
                    } else {
                        continue;
                    }
                    let log_entry = room.round_input_log.entry(auth_pk.clone()).or_default();
                    if log_entry.len() < 18_000 {
                        log_entry.push((tick, input_bits, garbage_queued.min(24)));
                    }
                    room.broadcast(
                        &ServerMessage::RelayInput {
                            room_id,
                            pubkey: auth_pk.clone(),
                            tick,
                            input_bits,
                            state_hash,
                            garbage_queued: garbage_queued.min(24),
                        },
                        Some(&auth_pk),
                    );
                }
            }

            ClientMessage::RelayAttack {
                room_id,
                from_pubkey: _,
                lines,
            } => {
                // Anti-spoof & anti-exploit: bind sender to auth_pk, verify active room & alive status, apply handicap
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                if lines == 0 {
                    continue;
                }
                let mut rooms = state.rooms.write().await;
                if let Some(room) = rooms.get_mut(&room_id) {
                    if !room.round_active {
                        continue;
                    }
                    let Some(sender_peer) = room.peers.get(&auth_pk) else {
                        continue;
                    };
                    if !sender_peer.alive || sender_peer.config.spectator {
                        continue;
                    }
                    let atk_pct = sender_peer.config.handicap_attack_pct.clamp(50, 200) as u32;
                    let scaled_lines = ((lines.min(24) * atk_pct) + 50) / 100;
                    let capped_lines = scaled_lines.clamp(1, 24);

                    let target_mode = sender_peer.config.target_mode.clone();
                    let manual_pk = sender_peer.config.manual_target_pubkey.clone();
                    let last_atk = sender_peer.last_attacker.clone();
                    let sender_team = sender_peer.config.team.clone();

                    let mut candidates: Vec<(String, u16)> = room
                        .peers
                        .iter()
                        .filter(|(pk, p)| {
                            *pk != &auth_pk
                                && p.alive
                                && !p.config.spectator
                                && (sender_team == "FFA" || sender_team.is_empty() || p.config.team != sender_team)
                        })
                        .map(|(pk, p)| (pk.clone(), p.board_height))
                        .collect();
                    candidates.sort_by(|a, b| a.0.cmp(&b.0));

                    if candidates.is_empty() {
                        continue;
                    }

                    room.attack_seq = room.attack_seq.wrapping_add(1);
                    let chosen_pk = if candidates.len() == 1 {
                        candidates[0].0.clone()
                    } else {
                        match target_mode.as_str() {
                            "lowboard" => candidates
                                .iter()
                                .min_by_key(|(_, h)| *h)
                                .map(|(pk, _)| pk.clone())
                                .unwrap_or_else(|| candidates[0].0.clone()),
                            "highboard" => candidates
                                .iter()
                                .max_by_key(|(_, h)| *h)
                                .map(|(pk, _)| pk.clone())
                                .unwrap_or_else(|| candidates[0].0.clone()),
                            "payback" => last_atk
                                .filter(|pk| candidates.iter().any(|(c, _)| c == pk))
                                .unwrap_or_else(|| {
                                    candidates[(room.attack_seq as usize) % candidates.len()].0.clone()
                                }),
                            "manual" => manual_pk
                                .filter(|pk| candidates.iter().any(|(c, _)| c == pk))
                                .unwrap_or_else(|| {
                                    candidates[(room.attack_seq as usize) % candidates.len()].0.clone()
                                }),
                            _ => candidates[(room.attack_seq as usize) % candidates.len()].0.clone(),
                        }
                    };

                    if let Some(target_peer) = room.peers.get_mut(&chosen_pk) {
                        target_peer.last_attacker = Some(auth_pk.clone());
                        let _ = target_peer.tx.try_send(ServerMessage::RelayAttack {
                            room_id,
                            from_pubkey: auth_pk,
                            lines: capped_lines,
                        });
                    }
                }
            }

            ClientMessage::UpdateRoomRules {
                room_id,
                ruleset_hash,
                ruleset_name,
                ruleset_json,
                turn_based_pieces,
                first_to,
                time_control_secs,
                is_public,
                room_topology,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) || ruleset_json.len() > 262_144 {
                    continue;
                }
                let mut rooms = state.rooms.write().await;
                if let Some(room) = rooms.get_mut(&room_id) {
                    if room.host_pubkey != auth_pk {
                        warn!(%room_id, pubkey = %short_pk(&auth_pk), "non-host attempted to update room rules");
                        let _ = tx.try_send(ServerMessage::Error {
                            message: String::from("only the room host can change versus rules"),
                        });
                        continue;
                    }
                    if room.round_active {
                        warn!(%room_id, pubkey = %short_pk(&auth_pk), "attempted to update room rules during active round");
                        let _ = tx.try_send(ServerMessage::Error {
                            message: String::from("cannot change rules while a round is active"),
                        });
                        continue;
                    }
                    let clamped_ft = first_to.clamp(1, 20);
                    let clamped_turn = turn_based_pieces.min(10);
                    let clamped_time = time_control_secs.min(600);
                    let topo = match room_topology.as_str() {
                        "raid_boss" | "koth" | "bounty" | "swiss" => room_topology,
                        _ => String::from("standard"),
                    };
                    room.ruleset_hash = ruleset_hash.clone();
                    room.ruleset_name = ruleset_name.clone();
                    room.ruleset_json = Some(ruleset_json.clone());
                    room.turn_based_pieces = clamped_turn;
                    room.first_to = clamped_ft;
                    room.time_control_secs = clamped_time;
                    room.is_public = is_public;
                    room.room_topology = topo.clone();
                    room.per_player_rulesets.clear();
                    room.scores.clear();
                    room.reset_commit();
                    info!(
                        %room_id,
                        host = %short_pk(&auth_pk),
                        ruleset = %ruleset_name,
                        first_to = clamped_ft,
                        turn_based_pieces = clamped_turn,
                        time_control_secs = clamped_time,
                        is_public,
                        topology = %topo,
                        "room rules updated"
                    );
                    room.broadcast(
                        &ServerMessage::RoomRulesUpdated {
                            room_id,
                            ruleset_hash,
                            ruleset_name,
                            ruleset_json,
                            turn_based_pieces: clamped_turn,
                            first_to: clamped_ft,
                            time_control_secs: clamped_time,
                            is_public,
                            room_topology: topo,
                        },
                        None,
                    );
                }
            }

            ClientMessage::TurnEnded {
                room_id,
                from_pubkey: _,
                turn_seq: _,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                let mut rooms = state.rooms.write().await;
                if let Some(room) = rooms.get_mut(&room_id) {
                    if !room.round_active || room.turn_based_pieces == 0 {
                        continue;
                    }
                    // Authoritative turn check: only current turn_owner can hand off the turn!
                    if room.turn_owner.as_deref() != Some(auth_pk.as_str()) {
                        continue;
                    }
                    let mut active_peers: Vec<String> = room
                        .peers
                        .iter()
                        .filter(|(_, p)| p.alive && !p.config.spectator)
                        .map(|(pk, _)| pk.clone())
                        .collect();
                    active_peers.sort();
                    if active_peers.is_empty() {
                        continue;
                    }
                    let next_pk = if let Some(pos) = active_peers.iter().position(|p| p == &auth_pk) {
                        active_peers[(pos + 1) % active_peers.len()].clone()
                    } else {
                        active_peers[0].clone()
                    };
                    room.turn_owner = Some(next_pk.clone());
                    room.turn_seq = room.turn_seq.wrapping_add(1);
                    let seq = room.turn_seq;
                    room.broadcast(
                        &ServerMessage::TurnChanged {
                            room_id,
                            active_pubkey: next_pk,
                            turn_seq: seq,
                        },
                        None,
                    );
                }
            }

            ClientMessage::ModCommand {
                room_id,
                command,
                target,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                let mut rooms = state.rooms.write().await;
                let Some(room) = rooms.get_mut(&room_id) else {
                    continue;
                };
                if room.host_pubkey != auth_pk {
                    warn!(%room_id, pubkey = %short_pk(&auth_pk), %command, "non-host attempted mod command");
                    let _ = tx.try_send(ServerMessage::SystemNotice {
                        room_id,
                        text: String::from("Host permission required for this command."),
                    });
                    continue;
                }

                match command.as_str() {
                    "abort" => {
                        info!(%room_id, host = %short_pk(&auth_pk), "host aborted match");
                        room.round_active = false;
                        room.turn_owner = None;
                        room.active_seed_hex = None;
                        room.round_input_log.clear();
                        room.shared_nexus_cells = [0u8; 16];
                        room.scores.clear();
                        room.reset_commit();
                        room.broadcast(
                            &ServerMessage::MatchAborted {
                                room_id,
                                reason: String::from("Host aborted the match."),
                            },
                            None,
                        );
                    }
                    "kick" | "ban" => {
                        let Some(q) = target.as_deref() else { continue };
                        let Some(target_pk) = room.resolve_target(q) else {
                            let _ = tx.try_send(ServerMessage::SystemNotice {
                                room_id,
                                text: format!("Player '{q}' not found."),
                            });
                            continue;
                        };
                        if target_pk == auth_pk {
                            continue;
                        }
                        if command == "ban" {
                            room.banned.insert(target_pk.clone());
                        }
                        if let Some(removed) = room.peers.remove(&target_pk) {
                            info!(
                                %room_id,
                                host = %short_pk(&auth_pk),
                                action = %command,
                                target = %short_pk(&target_pk),
                                callsign = %removed.config.callsign,
                                "moderation action applied"
                            );
                            let _ = removed.tx.try_send(ServerMessage::Kicked {
                                room_id: room_id.clone(),
                                reason: if command == "ban" {
                                    String::from("You were banned by the host.")
                                } else {
                                    String::from("You were kicked by the host.")
                                },
                            });
                            room.scores.remove(&target_pk);
                            room.per_player_rulesets.remove(&target_pk);
                            room.broadcast(
                                &ServerMessage::PeerLeft {
                                    room_id: room_id.clone(),
                                    pubkey: target_pk.clone(),
                                },
                                None,
                            );
                            room.broadcast(
                                &ServerMessage::SystemNotice {
                                    room_id: room_id.clone(),
                                    text: format!(
                                        "{} was {} by host.",
                                        removed.config.callsign,
                                        if command == "ban" { "banned" } else { "kicked" }
                                    ),
                                },
                                None,
                            );
                            if !room.round_active {
                                room.reset_commit();
                            } else {
                                let mut alive_peers: Vec<(String, String)> = room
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
                                if alive_peers.len() <= 1 || single_team_remains {
                                    room.round_active = false;
                                    room.turn_owner = None;
                                    room.active_seed_hex = None;
                                    room.round_input_log.clear();
                                    room.shared_nexus_cells = [0u8; 16];
                                    let winner = alive_peers.first().map(|(pk, _)| pk.clone());
                                    let mut match_winner = None;
                                    if single_team_remains {
                                        let win_team = alive_peers[0].1.clone();
                                        let mut team_members: Vec<String> = room
                                            .peers
                                            .iter()
                                            .filter(|(_, p)| !p.config.spectator && p.config.team == win_team)
                                            .map(|(pk, _)| pk.clone())
                                            .collect();
                                        team_members.sort();
                                        for member_pk in team_members {
                                            let score = room.scores.entry(member_pk.clone()).or_insert(0);
                                            *score += 1;
                                            if *score >= room.first_to && match_winner.is_none() {
                                                match_winner = Some(member_pk);
                                            }
                                        }
                                    } else if let Some(ref w) = winner {
                                        let score = room.scores.entry(w.clone()).or_insert(0);
                                        *score += 1;
                                        if *score >= room.first_to {
                                            match_winner = Some(w.clone());
                                        }
                                    }
                                    let scores = room.scores.clone();
                                    let ft = room.first_to;
                                    room.broadcast(
                                        &ServerMessage::RoundEnded {
                                            room_id,
                                            loser_pubkey: target_pk,
                                            winner_pubkey: winner,
                                            scores,
                                            first_to: ft,
                                            match_winner: match_winner.clone(),
                                        },
                                        None,
                                    );
                                    if match_winner.is_some() {
                                        room.scores.clear();
                                    }
                                } else if room.turn_based_pieces > 0
                                    && room.turn_owner.as_deref() == Some(target_pk.as_str())
                                {
                                    let next_pk = alive_peers
                                        .iter()
                                        .find(|(pk, _)| pk.as_str() > target_pk.as_str())
                                        .unwrap_or(&alive_peers[0])
                                        .0
                                        .clone();
                                    room.turn_owner = Some(next_pk.clone());
                                    room.turn_seq = room.turn_seq.wrapping_add(1);
                                    let seq = room.turn_seq;
                                    room.broadcast(
                                        &ServerMessage::TurnChanged {
                                            room_id,
                                            active_pubkey: next_pk,
                                            turn_seq: seq,
                                        },
                                        None,
                                    );
                                }
                            }
                        }
                    }
                    "unban" => {
                        if let Some(q) = target.as_deref() {
                            let q_low = q.trim().to_lowercase();
                            if q_low.is_empty() {
                                continue;
                            }
                            room.banned.retain(|pk| !pk.to_lowercase().starts_with(&q_low));
                            info!(%room_id, host = %short_pk(&auth_pk), target = q, "unbanned player");
                            room.broadcast(
                                &ServerMessage::SystemNotice {
                                    room_id,
                                    text: format!("Unbanned '{q}'."),
                                },
                                None,
                            );
                        }
                    }
                    "mute" | "unmute" => {
                        let Some(q) = target.as_deref() else { continue };
                        let Some(target_pk) = room.resolve_target(q) else {
                            let _ = tx.try_send(ServerMessage::SystemNotice {
                                room_id,
                                text: format!("Player '{q}' not found."),
                            });
                            continue;
                        };
                        let name = room
                            .peers
                            .get(&target_pk)
                            .map(|p| p.config.callsign.clone())
                            .unwrap_or_else(|| target_pk.clone());
                        if command == "mute" {
                            room.muted.insert(target_pk.clone());
                        } else {
                            room.muted.remove(&target_pk);
                        }
                        info!(%room_id, host = %short_pk(&auth_pk), action = %command, target = %short_pk(&target_pk), callsign = %name, "mute status changed");
                        room.broadcast(
                            &ServerMessage::SystemNotice {
                                room_id,
                                text: format!(
                                    "{name} was {}.",
                                    if command == "mute" { "muted" } else { "unmuted" }
                                ),
                            },
                            None,
                        );
                    }
                    "host" => {
                        let Some(q) = target.as_deref() else { continue };
                        let Some(target_pk) = room.resolve_target(q) else {
                            let _ = tx.try_send(ServerMessage::SystemNotice {
                                room_id,
                                text: format!("Player '{q}' not found."),
                            });
                            continue;
                        };
                        room.host_pubkey = target_pk.clone();
                        info!(%room_id, old_host = %short_pk(&auth_pk), new_host = %short_pk(&target_pk), "host transferred");
                        room.broadcast(
                            &ServerMessage::HostChanged {
                                room_id: room_id.clone(),
                                host_pubkey: target_pk,
                            },
                            None,
                        );
                    }
                    _ => {}
                }
            }

            ClientMessage::RoundLost { room_id } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                let mut rooms = state.rooms.write().await;
                if let Some(room) = rooms.get_mut(&room_id) {
                    if !room.round_active {
                        continue;
                    }
                    let Some(p) = room.peers.get_mut(&auth_pk) else {
                        continue;
                    };
                    if !p.alive || p.config.spectator {
                        continue;
                    }
                    p.alive = false;
                    let mut alive_peers: Vec<(String, String)> = room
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
                        // In 3+ player Chess-Turn mode, advance turn clockwise if the eliminated player owned the turn
                        if room.turn_based_pieces > 0
                            && room.turn_owner.as_deref() == Some(auth_pk.as_str())
                        {
                            let next_pk = alive_peers
                                .iter()
                                .find(|(pk, _)| pk.as_str() > auth_pk.as_str())
                                .unwrap_or(&alive_peers[0])
                                .0
                                .clone();
                            room.turn_owner = Some(next_pk.clone());
                            room.turn_seq = room.turn_seq.wrapping_add(1);
                            let seq = room.turn_seq;
                            room.broadcast(
                                &ServerMessage::TurnChanged {
                                    room_id,
                                    active_pubkey: next_pk,
                                    turn_seq: seq,
                                },
                                None,
                            );
                        }
                        continue;
                    }
                    room.round_active = false;
                    room.turn_owner = None;
                    room.active_seed_hex = None;
                    room.round_input_log.clear();
                    room.shared_nexus_cells = [0u8; 16];
                    let winner = alive_peers.first().map(|(pk, _)| pk.clone());
                    let mut match_winner = None;
                    if single_team_remains {
                        let win_team = alive_peers[0].1.clone();
                        let mut team_members: Vec<String> = room
                            .peers
                            .iter()
                            .filter(|(_, p)| !p.config.spectator && p.config.team == win_team)
                            .map(|(pk, _)| pk.clone())
                            .collect();
                        team_members.sort();
                        for member_pk in team_members {
                            let score = room.scores.entry(member_pk.clone()).or_insert(0);
                            *score += 1;
                            if *score >= room.first_to && match_winner.is_none() {
                                match_winner = Some(member_pk);
                            }
                        }
                    } else if let Some(ref w) = winner {
                        let score = room.scores.entry(w.clone()).or_insert(0);
                        *score += 1;
                        if *score >= room.first_to {
                            match_winner = Some(w.clone());
                        }
                    }
                    let scores = room.scores.clone();
                    let ft = room.first_to;
                    info!(
                        %room_id,
                        loser = %short_pk(&auth_pk),
                        winner = winner.as_deref().map(short_pk).unwrap_or("-"),
                        match_winner = match_winner.as_deref().map(short_pk).unwrap_or("-"),
                        first_to = ft,
                        "round ended"
                    );
                    room.broadcast(
                        &ServerMessage::RoundEnded {
                            room_id,
                            loser_pubkey: auth_pk,
                            winner_pubkey: winner,
                            scores,
                            first_to: ft,
                            match_winner: match_winner.clone(),
                        },
                        None,
                    );
                    // Reset scoreboard if someone won the FT(x) set
                    if match_winner.is_some() {
                        room.scores.clear();
                    }
                }
            }
            ClientMessage::MatchmakingJoin {
                pubkey,
                player_config,
            } => {
                if let (Some(old_r), Some(old_pk)) = (current_room.take(), current_pubkey.take()) {
                    leave_room(&state, &old_r, &old_pk).await;
                }
                let cfg = player_config.unwrap_or_default();
                let mut mm = state.matchmaking_queue.write().await;
                mm.retain(|t| t.pubkey != pubkey && !t.tx.is_closed());
                let mut matched = None;
                while let Some(cand) = mm.pop_front() {
                    if !cand.tx.is_closed() {
                        matched = Some(cand);
                        break;
                    }
                }
                if let Some(opponent) = matched {
                    let seq = state.mm_seq.fetch_add(1, Ordering::Relaxed);
                    let room_id = format!("CASUAL-MM{seq:04}");
                    info!(
                        %room_id,
                        player_a = %short_pk(&opponent.pubkey),
                        player_b = %short_pk(&pubkey),
                        "matchmaking pair created"
                    );
                    let notice = format!("Casual 1v1 Matched! Join room {room_id} (FT5 Standard Modern)");
                    try_send_msg(
                        &opponent.tx,
                        ServerMessage::SystemNotice {
                            room_id: room_id.clone(),
                            text: notice.clone(),
                        },
                    );
                    try_send_msg(
                        &tx,
                        ServerMessage::SystemNotice {
                            room_id,
                            text: notice,
                        },
                    );
                } else {
                    mm.push_back(MatchmakingTicket {
                        pubkey: pubkey.clone(),
                        tx: tx.clone(),
                        _config: cfg,
                    });
                    info!(pubkey = %short_pk(&pubkey), queue_len = mm.len(), "queued for matchmaking");
                    current_pubkey = Some(pubkey);
                    try_send_msg(
                        &tx,
                        ServerMessage::SystemNotice {
                            room_id: String::from("MATCHMAKING"),
                            text: String::from("Queued for Casual 1v1 (FT5 Standard Modern)..."),
                        },
                    );
                }
            }
            ClientMessage::MatchmakingCancel { pubkey: _ } => {
                if let Some(ref auth_pk) = current_pubkey {
                    let mut mm = state.matchmaking_queue.write().await;
                    let before = mm.len();
                    mm.retain(|t| t.pubkey != *auth_pk);
                    if mm.len() != before {
                        info!(pubkey = %short_pk(auth_pk), queue_len = mm.len(), "left matchmaking queue");
                    }
                }
            }
            ClientMessage::SetPlayerRuleset {
                room_id,
                target_pubkey,
                ruleset_json,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else { continue };
                if current_room.as_deref() != Some(room_id.as_str()) { continue; }
                if ruleset_json.as_ref().map(|s| s.len()).unwrap_or(0) > 262_144 { continue; }
                let mut rooms = state.rooms.write().await;
                if let Some(room) = rooms.get_mut(&room_id) {
                    if room.host_pubkey != auth_pk || !room.peers.contains_key(&target_pubkey) {
                        continue;
                    }
                    if let Some(ref js) = ruleset_json {
                        room.per_player_rulesets.insert(target_pubkey.clone(), js.clone());
                    } else {
                        room.per_player_rulesets.remove(&target_pubkey);
                    }
                    room.broadcast(
                        &ServerMessage::PlayerRulesetUpdated {
                            room_id,
                            target_pubkey,
                            ruleset_json,
                        },
                        None,
                    );
                }
            }
            ClientMessage::RelayEwPulse {
                room_id,
                target_pubkey,
                mode,
                strength,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else { continue };
                if current_room.as_deref() != Some(room_id.as_str()) { continue; }
                let rooms = state.rooms.read().await;
                if let Some(room) = rooms.get(&room_id) {
                    if !room.round_active { continue; }
                    let Some(sender_peer) = room.peers.get(&auth_pk) else { continue };
                    if !sender_peer.alive || sender_peer.config.spectator { continue; }
                    let sender_team = &sender_peer.config.team;
                    let is_valid_enemy = |pk: &String, p: &PeerConn| {
                        pk != &auth_pk
                            && p.alive
                            && !p.config.spectator
                            && (sender_team == "FFA" || sender_team.is_empty() || &p.config.team != sender_team)
                    };
                    let target = target_pubkey
                        .filter(|tpk| room.peers.get(tpk).map(|p| is_valid_enemy(tpk, p)).unwrap_or(false))
                        .or_else(|| {
                            room.peers
                                .iter()
                                .find(|(pk, p)| is_valid_enemy(pk, p))
                                .map(|(pk, _)| pk.clone())
                        });
                    if let Some(tpk) = target {
                        if let Some(tp) = room.peers.get(&tpk) {
                            let _ = tp.tx.try_send(ServerMessage::EwPulseReceived {
                                room_id,
                                from_pubkey: auth_pk,
                                mode: mode.clamp(1, 3),
                                strength: strength.clamp(1, 12),
                            });
                        }
                    }
                }
            }
            ClientMessage::RelayChronoRipple {
                room_id,
                target_pubkey,
                ticks_ago,
                lines,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else { continue };
                if current_room.as_deref() != Some(room_id.as_str()) { continue; }
                let rooms = state.rooms.read().await;
                if let Some(room) = rooms.get(&room_id) {
                    if !room.round_active { continue; }
                    let Some(sender_peer) = room.peers.get(&auth_pk) else { continue };
                    if !sender_peer.alive || sender_peer.config.spectator { continue; }
                    let sender_team = &sender_peer.config.team;
                    let is_valid_enemy = |pk: &String, p: &PeerConn| {
                        pk != &auth_pk
                            && p.alive
                            && !p.config.spectator
                            && (sender_team == "FFA" || sender_team.is_empty() || &p.config.team != sender_team)
                    };
                    let target = target_pubkey
                        .filter(|tpk| room.peers.get(tpk).map(|p| is_valid_enemy(tpk, p)).unwrap_or(false))
                        .or_else(|| {
                            room.peers
                                .iter()
                                .find(|(pk, p)| is_valid_enemy(pk, p))
                                .map(|(pk, _)| pk.clone())
                        });
                    if let Some(tpk) = target {
                        if let Some(tp) = room.peers.get(&tpk) {
                            let _ = tp.tx.try_send(ServerMessage::ChronoRippleReceived {
                                room_id,
                                from_pubkey: auth_pk,
                                ticks_ago: ticks_ago.min(240),
                                lines: lines.clamp(1, 6),
                            });
                        }
                    }
                }
            }
            ClientMessage::SharedNexusStamp { room_id, mx, my } => {
                let Some(auth_pk) = current_pubkey.clone() else { continue };
                if current_room.as_deref() != Some(room_id.as_str()) || mx >= 4 || my >= 4 {
                    continue;
                }
                let mut rooms = state.rooms.write().await;
                if let Some(room) = rooms.get_mut(&room_id) {
                    if !room.round_active { continue; }
                    let Some(sender_team) = room.peers.get(&auth_pk).and_then(|p| {
                        if p.alive && !p.config.spectator {
                            Some(p.config.team.clone())
                        } else {
                            None
                        }
                    }) else {
                        continue;
                    };
                    let idx = (my as usize) * 4 + (mx as usize);
                    room.shared_nexus_cells[idx] = 1;
                    let mut cleared = 0u32;
                    for row in 0..4 {
                        if (0..4).all(|c| room.shared_nexus_cells[row * 4 + c] != 0) {
                            cleared += 1;
                            for c in 0..4 {
                                room.shared_nexus_cells[row * 4 + c] = 0;
                            }
                        }
                    }
                    let bonus = cleared * 4;
                    let det = if bonus > 0 { Some(auth_pk.clone()) } else { None };
                    let cells = room.shared_nexus_cells.to_vec();
                    room.broadcast(
                        &ServerMessage::SharedNexusUpdated {
                            room_id: room_id.clone(),
                            cells,
                            detonated_by: det,
                            bonus_attack: bonus,
                        },
                        None,
                    );
                    if bonus > 0 {
                        for (pk, peer) in &room.peers {
                            let is_enemy = pk != &auth_pk
                                && peer.alive
                                && !peer.config.spectator
                                && (sender_team == "FFA"
                                    || sender_team.is_empty()
                                    || peer.config.team != sender_team);
                            if is_enemy {
                                let _ = peer.tx.try_send(ServerMessage::RelayAttack {
                                    room_id: room_id.clone(),
                                    from_pubkey: auth_pk.clone(),
                                    lines: bonus,
                                });
                            }
                        }
                    }
                }
            }
            ClientMessage::RequestSpectateCatchup { room_id } => {
                if current_room.as_deref() != Some(room_id.as_str()) { continue; }
                let rooms = state.rooms.read().await;
                if let Some(room) = rooms.get(&room_id) {
                    if !room.round_active { continue; }
                    if let Some(ref seed) = room.active_seed_hex {
                        let _ = tx.try_send(ServerMessage::SpectateCatchup {
                            room_id,
                            seed_hex: seed.clone(),
                            ruleset_json: room.ruleset_json.clone(),
                            peer_inputs: room.round_input_log.clone(),
                        });
                    }
                }
            }
            ClientMessage::SpectatorMutatorBid {
                room_id,
                effect_id,
                target_tick,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else { continue };
                if current_room.as_deref() != Some(room_id.as_str()) { continue; }
                let rooms = state.rooms.read().await;
                if let Some(room) = rooms.get(&room_id) {
                    if !room.round_active { continue; }
                    let callsign = room
                        .peers
                        .get(&auth_pk)
                        .map(|p| p.config.callsign.clone())
                        .unwrap_or_else(|| String::from("Spectator"));
                    let eff: String = effect_id.chars().take(48).collect();
                    room.broadcast(
                        &ServerMessage::SpectatorMutatorScheduled {
                            room_id,
                            from_callsign: callsign,
                            effect_id: eff,
                            target_tick,
                        },
                        None,
                    );
                }
            }
        }
    }

    if let Some(ref pk) = current_pubkey {
        let mut mm = state.matchmaking_queue.write().await;
        mm.retain(|t| t.pubkey != *pk);
    }
    let disconnect_room = current_room.clone();
    let disconnect_pk = current_pubkey.clone();
    if let (Some(room_id), Some(pubkey)) = (current_room, current_pubkey) {
        leave_room(&state, &room_id, &pubkey).await;
    }
    let active = state.active_ws.fetch_sub(1, Ordering::Relaxed).saturating_sub(1);
    info!(
        %peer_addr,
        room_id = disconnect_room.as_deref().unwrap_or("-"),
        pubkey = disconnect_pk.as_deref().map(short_pk).unwrap_or("-"),
        active_ws = active,
        "websocket disconnected"
    );
    writer.abort();
}

async fn leave_room(state: &Arc<AppState>, room_id: &str, pubkey: &str) {
    let mut rooms = state.rooms.write().await;
    if let Some(room) = rooms.get_mut(room_id) {
        let (departed_name, was_alive_player) = room
            .peers
            .get(pubkey)
            .map(|p| (p.config.callsign.clone(), p.alive && !p.config.spectator))
            .unwrap_or_else(|| (pubkey.chars().take(8).collect(), false));
        let was_active = room.round_active;

        room.peers.remove(pubkey);
        room.scores.remove(pubkey);
        room.per_player_rulesets.remove(pubkey);
        info!(
            %room_id,
            pubkey = %short_pk(pubkey),
            callsign = %departed_name,
            remaining_peers = room.peers.len(),
            "peer left room"
        );
        if !was_active {
            room.reset_commit();
        }

        // Only trigger forfeit/round-end if an ALIVE non-spectator player left mid-round!
        if was_active && was_alive_player {
            let mut alive_remaining: Vec<(String, String)> = room
                .peers
                .iter()
                .filter(|(_, p)| p.alive && !p.config.spectator)
                .map(|(pk, p)| (pk.clone(), p.config.team.clone()))
                .collect();
            alive_remaining.sort_by(|a, b| a.0.cmp(&b.0));
            let single_team_remains = alive_remaining.len() > 1
                && alive_remaining[0].1 != "FFA"
                && !alive_remaining[0].1.is_empty()
                && alive_remaining.iter().all(|(_, t)| t == &alive_remaining[0].1);

            if alive_remaining.len() <= 1 || single_team_remains {
                room.round_active = false;
                room.turn_owner = None;
                room.active_seed_hex = None;
                room.round_input_log.clear();
                room.shared_nexus_cells = [0u8; 16];
                room.reset_commit();
                let winner = alive_remaining.first().map(|(pk, _)| pk.clone());
                let mut match_winner = None;
                let active_in_room = room
                    .peers
                    .values()
                    .filter(|p| !p.config.spectator)
                    .count();
                if single_team_remains {
                    let win_team = alive_remaining[0].1.clone();
                    let mut team_members: Vec<String> = room
                        .peers
                        .iter()
                        .filter(|(_, p)| !p.config.spectator && p.config.team == win_team)
                        .map(|(pk, _)| pk.clone())
                        .collect();
                    team_members.sort();
                    for member_pk in team_members {
                        let score = room.scores.entry(member_pk.clone()).or_insert(0);
                        *score += 1;
                        if *score >= room.first_to && match_winner.is_none() {
                            match_winner = Some(member_pk);
                        }
                    }
                    room.broadcast(
                        &ServerMessage::SystemNotice {
                            room_id: room_id.to_string(),
                            text: format!("{departed_name} disconnected!"),
                        },
                        None,
                    );
                } else if let Some(ref winner_pk) = winner {
                    if active_in_room <= 1 {
                        // 1v1 forfeit: award full FT set win
                        room.scores.insert(winner_pk.clone(), room.first_to);
                        match_winner = Some(winner_pk.clone());
                    } else {
                        // 3+ player lobby: award +1 round point (consistent with /kick)
                        let score = room.scores.entry(winner_pk.clone()).or_insert(0);
                        *score += 1;
                        if *score >= room.first_to {
                            match_winner = Some(winner_pk.clone());
                        }
                    }
                    room.broadcast(
                        &ServerMessage::SystemNotice {
                            room_id: room_id.to_string(),
                            text: format!("{departed_name} disconnected!"),
                        },
                        None,
                    );
                }
                let scores = room.scores.clone();
                let ft = room.first_to;
                room.broadcast(
                    &ServerMessage::RoundEnded {
                        room_id: room_id.to_string(),
                        loser_pubkey: pubkey.to_string(),
                        winner_pubkey: winner,
                        scores,
                        first_to: ft,
                        match_winner: match_winner.clone(),
                    },
                    None,
                );
                if match_winner.is_some() {
                    room.scores.clear();
                }
            } else if room.turn_based_pieces > 0
                && room.turn_owner.as_deref() == Some(pubkey)
            {
                // Advance turn clockwise in 3+ player Chess-Turn mode so remaining players don't soft-lock
                let next_pk = alive_remaining
                    .iter()
                    .find(|(pk, _)| pk.as_str() > pubkey)
                    .unwrap_or(&alive_remaining[0])
                    .0
                    .clone();
                room.turn_owner = Some(next_pk.clone());
                room.turn_seq = room.turn_seq.wrapping_add(1);
                let seq = room.turn_seq;
                room.broadcast(
                    &ServerMessage::TurnChanged {
                        room_id: room_id.to_string(),
                        active_pubkey: next_pk,
                        turn_seq: seq,
                    },
                    None,
                );
            }
        }

        // Deterministic host migration if host left
        if room.host_pubkey == pubkey {
            if let Some(next_host) = room.peer_pubkeys().into_iter().next() {
                info!(
                    %room_id,
                    old_host = %short_pk(pubkey),
                    new_host = %short_pk(&next_host),
                    "host migrated"
                );
                room.host_pubkey = next_host.clone();
                room.broadcast(
                    &ServerMessage::HostChanged {
                        room_id: room_id.to_string(),
                        host_pubkey: next_host,
                    },
                    None,
                );
            }
        }
        room.broadcast(
            &ServerMessage::PeerLeft {
                room_id: room_id.to_string(),
                pubkey: pubkey.to_string(),
            },
            None,
        );
        if room.peers.is_empty() {
            info!(%room_id, "room closed (empty)");
            rooms.remove(room_id);
        }
    }
}

async fn run_federation_gossip(state: Arc<AppState>) {
    if state.peer_urls.is_empty() {
        return;
    }
    info!(peers = state.peer_urls.len(), "starting federation gossip loop");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap_or_default();

    loop {
        for peer in &state.peer_urls {
            let url = format!("{}/federation/rooms", peer.trim_end_matches('/'));
            match client.get(&url).send().await {
                Ok(resp) => match resp.json::<FederationRoomsResponse>().await {
                    Ok(body) => {
                        let mut fed = state.federated_rooms.write().await;
                        // Only store rooms actually hosted by that peer to avoid echo loops
                        let direct: Vec<RoomSummary> = body
                            .rooms
                            .into_iter()
                            .filter(|r| r.host_server == body.server_id && r.host_server != state.server_id)
                            .collect();
                        debug!(%peer, remote_server = %body.server_id, rooms = direct.len(), "federation gossip synced");
                        fed.insert(peer.clone(), direct);
                    }
                    Err(e) => {
                        warn!(%peer, error = %e, "federation gossip failed to decode response");
                    }
                },
                Err(e) => {
                    warn!(%peer, error = %e, "federation gossip request failed");
                }
            }
        }
        tokio::time::sleep(Duration::from_secs(15)).await;
    }
}

#[tokio::main]
async fn main() {
    let env_filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("alt_f_tetra_relay_server=info,tower_http=info"));
    tracing_subscriber::fmt()
        .with_env_filter(env_filter)
        .with_target(true)
        .init();

    let args: Vec<String> = env::args().skip(1).collect();
    let default_port = env::var("PORT").unwrap_or_else(|_| String::from("8080"));
    let mut bind_addr = format!("0.0.0.0:{default_port}");
    let mut server_id = env::var("SERVER_ID").unwrap_or_else(|_| String::from("alt-f-tetra-relay-local"));
    let mut peer_urls: Vec<String> = Vec::new();

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--bind" if i + 1 < args.len() => {
                bind_addr = args[i + 1].clone();
                i += 2;
            }
            "--server-id" if i + 1 < args.len() => {
                server_id = args[i + 1].clone();
                i += 2;
            }
            "--peers" if i + 1 < args.len() => {
                peer_urls = args[i + 1]
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                i += 2;
            }
            _ => {
                i += 1;
            }
        }
    }

    let state = Arc::new(AppState::new(server_id.clone(), peer_urls.clone()));
    tokio::spawn(run_federation_gossip(state.clone()));

    let app = build_router(state);
    let addr: SocketAddr = bind_addr.parse().expect("invalid --bind address");
    info!(
        %server_id,
        %addr,
        ws_url = %format!("ws://{addr}/ws"),
        federation_url = %format!("http://{addr}/federation/rooms"),
        peers = %if peer_urls.is_empty() { String::from("none") } else { peer_urls.join(", ") },
        "Alt-F-Tetra relay-server listening"
    );

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("failed to bind TCP listener");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
        info!("Alt-F-Tetra relay-server shutting down gracefully");
    })
    .await
    .expect("server error");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn federation_rooms_returns_local_and_gossipped_rooms() {
        let state = Arc::new(AppState::new("node-a".to_string(), vec![]));
        {
            let (tx, _rx) = mpsc::channel(32);
            let mut rooms = state.rooms.write().await;
            let mut peers = HashMap::new();
            peers.insert(
                "pk1".to_string(),
                PeerConn {
                    tx,
                    config: PlayerConfig::default(),
                    board_height: 0,
                    last_attacker: None,
                    alive: true,
                },
            );
            rooms.insert(
                "room-1".to_string(),
                Room {
                    room_id: "room-1".to_string(),
                    host_pubkey: "pk1".to_string(),
                    ruleset_hash: "abc123".to_string(),
                    ruleset_name: "Standard Modern".to_string(),
                    ruleset_json: None,
                    turn_based_pieces: 0,
                    first_to: 3,
                    time_control_secs: 0,
                    is_public: true,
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
                    max_players: 32,
                    peers,
                    commit_reveal: CommitRevealSession::new(),
                    commit_started: false,
                },
            );
        }

        let resp = federation_rooms_handler(State(state)).await.into_response();
        assert_eq!(resp.status(), axum::http::StatusCode::OK);
    }
}
