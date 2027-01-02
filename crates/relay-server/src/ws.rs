use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};

use alt_f_tetra_core::DeterministicCommand;
use alt_f_tetra_protocol::{
    commit_signing_payload, join_signing_payload, normalize_pubkey_hex, random_hex,
    reveal_signing_payload, verify_ed25519, ClientMessage, ProtocolError, ServerMessage,
};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use futures_util::{SinkExt, StreamExt};
use tokio::sync::{mpsc, watch, RwLock};
use tracing::{debug, info, warn};

use crate::audit::spawn_round_audit;
use crate::matchmaking::try_match_pair;
use crate::room::{
    sanitize_player_config, short_pk, try_send_msg, PeerConn, Room, RoundAuditSnapshot,
    ALLOWED_MUTATOR_EFFECTS, CONTROL_CHANNEL_CAP, INITIAL_SPECTATOR_CREDITS, INPUT_CHANNEL_CAP,
};
use crate::state::{AppState, MatchmakingTicket};

const MAX_RULESET_JSON_BYTES: usize = 262_144;
const MAX_SHADOW_BATCH_ENTRIES: usize = 120;
const MAX_RELAY_COMMAND_JSON_BYTES: usize = 1_024;
const COMMIT_REVEAL_TIMEOUT: Duration = Duration::from_secs(12);
const CATCHUP_COOLDOWN: Duration = Duration::from_secs(5);
const EW_COOLDOWN: Duration = Duration::from_secs(2);
const CHRONO_COOLDOWN: Duration = Duration::from_secs(2);
const NEXUS_COOLDOWN: Duration = Duration::from_millis(250);

fn maybe_spawn_audit(state: &Arc<AppState>, snapshot: Option<RoundAuditSnapshot>) {
    let Some(snap) = snapshot else {
        return;
    };
    let Some(seed_hex) = snap.seed_hex else {
        return;
    };
    spawn_round_audit(
        state.clone(),
        snap.room_id,
        snap.ruleset_json.unwrap_or_default(),
        seed_hex,
        snap.input_log,
        snap.winner_pubkey,
        snap.queue_id,
        snap.loser_pubkey,
    );
}

struct TokenBucket {
    tokens: f64,
    capacity: f64,
    refill_per_sec: f64,
    last_refill: Instant,
    warned: bool,
}

impl TokenBucket {
    fn new(capacity: f64, refill_per_sec: f64) -> Self {
        Self {
            tokens: capacity,
            capacity,
            refill_per_sec,
            last_refill: Instant::now(),
            warned: false,
        }
    }

    fn consume(&mut self, cost: f64) -> bool {
        let now = Instant::now();
        let elapsed = now.duration_since(self.last_refill).as_secs_f64();
        self.last_refill = now;
        self.tokens = (self.tokens + elapsed * self.refill_per_sec).min(self.capacity);
        if self.tokens < cost {
            return false;
        }
        self.tokens -= cost;
        if self.warned && self.tokens >= 60.0 {
            self.warned = false;
        }
        true
    }
}

fn message_cost(msg: &ClientMessage) -> f64 {
    match msg {
        ClientMessage::RelayInput { .. } => 1.0,
        ClientMessage::RelayAttack { .. }
        | ClientMessage::TurnEnded { .. }
        | ClientMessage::RoundLost { .. }
        | ClientMessage::RelayEwPulse { .. }
        | ClientMessage::RelayChronoRipple { .. }
        | ClientMessage::SharedNexusStamp { .. }
        | ClientMessage::ShadowInputBatch { .. }
        | ClientMessage::RelayCommand { .. } => 5.0,
        ClientMessage::RoomChat { .. }
        | ClientMessage::RtcSignal { .. }
        | ClientMessage::UpdatePlayerConfig { .. }
        | ClientMessage::SeedCommit { .. }
        | ClientMessage::SeedReveal { .. }
        | ClientMessage::LeaveRoom { .. }
        | ClientMessage::MatchmakingCancel { .. } => 30.0,
        ClientMessage::JoinRoom { .. }
        | ClientMessage::UpdateRoomRules { .. }
        | ClientMessage::ModCommand { .. }
        | ClientMessage::SetPlayerRuleset { .. }
        | ClientMessage::MatchmakingJoin { .. }
        | ClientMessage::SpectatorMutatorBid { .. } => 100.0,
        ClientMessage::RequestSpectateCatchup { .. } => 300.0,
    }
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    ConnectInfo(peer_addr): ConnectInfo<SocketAddr>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    if state.active_ws.load(Ordering::Relaxed) >= state.config.max_ws_connections {
        warn!(%peer_addr, "rejecting websocket: connection cap reached");
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    let max_bytes = state.config.max_ws_message_bytes;
    ws.max_message_size(max_bytes)
        .max_frame_size(max_bytes)
        .on_upgrade(move |socket| handle_socket(socket, state, peer_addr))
}

async fn handle_socket(socket: WebSocket, state: Arc<AppState>, peer_addr: SocketAddr) {
    let conn_id = state.next_conn_id.fetch_add(1, Ordering::Relaxed);
    let active = state.active_ws.fetch_add(1, Ordering::Relaxed) + 1;
    info!(%peer_addr, conn_id, active_ws = active, "websocket connected");

    let (mut ws_tx, mut ws_rx) = socket.split();
    let (control_tx, mut control_rx) = mpsc::channel::<ServerMessage>(CONTROL_CHANNEL_CAP);
    let (input_tx, mut input_rx) = mpsc::channel::<ServerMessage>(INPUT_CHANNEL_CAP);
    let (conn_shutdown_tx, mut conn_shutdown_rx) = watch::channel(false);
    let mut writer_conn_shutdown = conn_shutdown_tx.subscribe();
    let mut writer_server_shutdown = state.shutdown_tx.subscribe();
    let mut reader_server_shutdown = state.shutdown_tx.subscribe();

    // Dual-channel biased writer: reliable control_tx always prioritized over droppable input_tx
    let writer = tokio::spawn(async move {
        loop {
            tokio::select! {
                biased;
                _ = writer_conn_shutdown.changed() => {
                    if *writer_conn_shutdown.borrow() {
                        // Drain any final queued control message (e.g. Kicked) before closing
                        while let Ok(msg) = control_rx.try_recv() {
                            if let Ok(text) = serde_json::to_string(&msg) {
                                let _ = ws_tx.send(Message::Text(text)).await;
                            }
                        }
                        let _ = ws_tx.send(Message::Close(None)).await;
                        break;
                    }
                }
                _ = writer_server_shutdown.changed() => {
                    if *writer_server_shutdown.borrow() {
                        let _ = ws_tx.send(Message::Close(None)).await;
                        break;
                    }
                }
                Some(msg) = control_rx.recv() => {
                    if let Ok(text) = serde_json::to_string(&msg) {
                        if ws_tx.send(Message::Text(text)).await.is_err() {
                            break;
                        }
                    }
                }
                Some(msg) = input_rx.recv() => {
                    if let Ok(text) = serde_json::to_string(&msg) {
                        if ws_tx.send(Message::Text(text)).await.is_err() {
                            break;
                        }
                    }
                }
                else => break,
            }
        }
    });

    let mut current_room: Option<String> = None;
    let mut current_pubkey: Option<String> = None;
    let mut bucket = TokenBucket::new(300.0, 300.0);
    let mut last_catchup: Option<Instant> = None;

    loop {
        let frame = tokio::select! {
            biased;
            _ = conn_shutdown_rx.changed() => {
                if *conn_shutdown_rx.borrow() {
                    break;
                }
                continue;
            }
            _ = reader_server_shutdown.changed() => {
                if *reader_server_shutdown.borrow() {
                    break;
                }
                continue;
            }
            next = ws_rx.next() => match next {
                Some(Ok(f)) => f,
                _ => break,
            }
        };

        let text = match frame {
            Message::Text(t) => t,
            Message::Binary(bin) => {
                if !bucket.consume(1.0) {
                    if !bucket.warned {
                        warn!(
                            %peer_addr,
                            conn_id,
                            room_id = current_room.as_deref().unwrap_or("-"),
                            pubkey = current_pubkey.as_deref().map(short_pk).unwrap_or("-"),
                            "rate limit exceeded; dropping binary frames"
                        );
                        bucket.warned = true;
                    }
                    continue;
                }
                if bin.len() == 7 || bin.len() == 8 {
                    if let (Some(rid), Some(pk)) = (&current_room, &current_pubkey) {
                        let tick = u32::from_le_bytes([bin[0], bin[1], bin[2], bin[3]]) as u64;
                        let input_bits = u16::from_le_bytes([bin[4], bin[5]]);
                        let garbage_queued = (bin[6] as u32).min(24);
                        let board_height_opt = if bin.len() == 8 {
                            Some((bin[7] as u16).min(40))
                        } else {
                            None
                        };
                        if let Some(room_arc) = state.get_room(rid).await {
                            let mut room = room_arc.write().await;
                            let turn_ok = room.turn_based_pieces == 0
                                || room.turn_owner.as_deref() == Some(pk.as_str());
                            let valid = room.round_active
                                && turn_ok
                                && room
                                    .peers
                                    .get_mut(pk)
                                    .map(|p| {
                                        if p.conn_id == conn_id && p.alive && !p.config.spectator {
                                            if let Some(bh) = board_height_opt {
                                                p.board_height = bh;
                                            }
                                            true
                                        } else {
                                            false
                                        }
                                    })
                                    .unwrap_or(false);
                            if valid {
                                state.relayed_frames.fetch_add(1, Ordering::Relaxed);
                                if room.round_input_log.contains_key(pk)
                                    || room.round_input_log.len()
                                        < state.config.max_round_input_log_peers
                                {
                                    let log_entry =
                                        room.round_input_log.entry(pk.clone()).or_default();
                                    if log_entry.len() < state.config.max_round_input_log_per_peer {
                                        log_entry.push((tick, input_bits, garbage_queued));
                                    }
                                }
                                room.broadcast_input(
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
                warn!(%peer_addr, conn_id, error = %e, "invalid client message json");
                try_send_msg(
                    &control_tx,
                    ServerMessage::Error {
                        message: format!("invalid message json: {e}"),
                    },
                );
                continue;
            }
        };

        let cost = message_cost(&client_msg);
        if !bucket.consume(cost) {
            if !bucket.warned {
                warn!(
                    %peer_addr,
                    conn_id,
                    room_id = current_room.as_deref().unwrap_or("-"),
                    pubkey = current_pubkey.as_deref().map(short_pk).unwrap_or("-"),
                    cost,
                    "rate limit exceeded; dropping message"
                );
                bucket.warned = true;
            }
            continue;
        }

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
                    warn!(%peer_addr, conn_id, "join rejected: invalid room ID length");
                    try_send_msg(
                        &control_tx,
                        ServerMessage::Error {
                            message: String::from("Invalid room ID length."),
                        },
                    );
                    continue;
                }
                let pubkey = match normalize_pubkey_hex(&pubkey) {
                    Ok(pk) => pk,
                    Err(e) => {
                        warn!(%peer_addr, conn_id, error = %e, "join rejected: invalid pubkey");
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: format!("invalid pubkey: {e}"),
                            },
                        );
                        continue;
                    }
                };
                if ruleset_json.as_ref().map(|s| s.len()).unwrap_or(0) > MAX_RULESET_JSON_BYTES {
                    warn!(%peer_addr, %room_id, pubkey = %short_pk(&pubkey), "join rejected: ruleset JSON exceeds 256 KiB");
                    try_send_msg(
                        &control_tx,
                        ServerMessage::Error {
                            message: String::from("Ruleset JSON exceeds 256 KiB limit."),
                        },
                    );
                    continue;
                }
                if let Some(sig) = &signature_hex {
                    let payload = join_signing_payload(&room_id, &ruleset_hash);
                    if let Err(e) = verify_ed25519(&pubkey, &payload, sig) {
                        warn!(%peer_addr, %room_id, pubkey = %short_pk(&pubkey), error = %e, "join signature rejected");
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: format!("join signature rejected: {e}"),
                            },
                        );
                        continue;
                    }
                }

                if let (Some(prev_r), Some(prev_pk)) = (current_room.take(), current_pubkey.take())
                {
                    leave_room(&state, &prev_r, &prev_pk, conn_id).await;
                }

                let ruleset_name: String = ruleset_name.trim().chars().take(64).collect();
                let ruleset_hash: String = ruleset_hash.trim().chars().take(128).collect();
                let cfg = sanitize_player_config(player_config.unwrap_or_default());

                let mut rooms = state.rooms.write().await;
                let (room_arc, created_room) = if let Some(existing) = rooms.get(&room_id) {
                    (existing.clone(), false)
                } else {
                    if rooms.len() >= state.config.max_rooms {
                        warn!(%peer_addr, %room_id, max_rooms = state.config.max_rooms, "join rejected: server room cap reached");
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: String::from("Server room capacity reached."),
                            },
                        );
                        continue;
                    }
                    let arc = Arc::new(RwLock::new(Room::new(
                        room_id.clone(),
                        pubkey.clone(),
                        ruleset_hash.clone(),
                        ruleset_name.clone(),
                        ruleset_json.clone(),
                    )));
                    rooms.insert(room_id.clone(), arc.clone());
                    state.active_rooms.store(rooms.len(), Ordering::Relaxed);
                    (arc, true)
                };

                let mut room = room_arc.write().await;
                // Release outer map lock only after peer validation/insertion is complete
                if room.banned.contains(&pubkey) {
                    warn!(%peer_addr, %room_id, pubkey = %short_pk(&pubkey), "join rejected: peer is banned");
                    try_send_msg(
                        &control_tx,
                        ServerMessage::Kicked {
                            room_id,
                            reason: String::from("You are banned from this room."),
                        },
                    );
                    continue;
                }
                if room.peers.contains_key(&pubkey) && signature_hex.is_none() {
                    warn!(%peer_addr, %room_id, pubkey = %short_pk(&pubkey), "join rejected: pubkey already active without signature");
                    try_send_msg(
                        &control_tx,
                        ServerMessage::Error {
                            message: String::from(
                                "Pubkey already active in room (signature required).",
                            ),
                        },
                    );
                    continue;
                }
                if let Some(ref reserved) = room.reserved_pubkeys {
                    if !reserved.contains(&pubkey) {
                        warn!(%peer_addr, %room_id, pubkey = %short_pk(&pubkey), "join rejected: room reserved for matched players");
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: String::from("This room is reserved for matched players."),
                            },
                        );
                        continue;
                    }
                }
                if !room.peers.contains_key(&pubkey) && room.peers.len() >= room.max_players {
                    warn!(%peer_addr, %room_id, pubkey = %short_pk(&pubkey), max_players = room.max_players, "join rejected: room full");
                    try_send_msg(
                        &control_tx,
                        ServerMessage::Error {
                            message: String::from("Room is full."),
                        },
                    );
                    continue;
                }

                // Close older socket on authenticated duplicate-pubkey reconnect
                let mut reconnect_audit = None;
                if let Some(old_peer) = room.peers.remove(&pubkey) {
                    old_peer.close_socket();
                    if old_peer.alive && !old_peer.config.spectator && room.round_active {
                        reconnect_audit =
                            room.resolve_elimination(&pubkey, true, Some(&old_peer.config.callsign));
                    }
                }

                let join_alive = !room.round_active && !cfg.spectator;
                room.peers.insert(
                    pubkey.clone(),
                    PeerConn {
                        conn_id,
                        control_tx: control_tx.clone(),
                        input_tx: input_tx.clone(),
                        shutdown_tx: conn_shutdown_tx.clone(),
                        config: cfg.clone(),
                        board_height: 0,
                        last_attacker: None,
                        alive: join_alive,
                        last_ew_pulse: None,
                        last_chrono_ripple: None,
                        last_nexus_stamp: None,
                    },
                );
                if !room.round_active {
                    room.reset_commit();
                }
                drop(rooms);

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
                try_send_msg(
                    &control_tx,
                    ServerMessage::RoomState {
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
                    },
                );

                room.broadcast_control(
                    &ServerMessage::PeerJoined {
                        room_id: room.room_id.clone(),
                        pubkey: pubkey.clone(),
                        config: cfg,
                    },
                    Some(&pubkey),
                );
                drop(room);
                maybe_spawn_audit(&state, reconnect_audit);

                current_room = Some(room_id);
                current_pubkey = Some(pubkey);
            }

            ClientMessage::UpdatePlayerConfig {
                room_id,
                pubkey: _,
                config,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    let Some(updated) = room.apply_player_config_update(&auth_pk, conn_id, config)
                    else {
                        continue;
                    };
                    room.broadcast_control(
                        &ServerMessage::PlayerConfigUpdated {
                            room_id,
                            pubkey: auth_pk,
                            config: updated,
                        },
                        None,
                    );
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
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let room = room_arc.read().await;
                    let Some(peer) = room.peers.get(&auth_pk) else {
                        continue;
                    };
                    if peer.conn_id != conn_id {
                        continue;
                    }
                    if room.muted.contains(&auth_pk) {
                        try_send_msg(
                            &control_tx,
                            ServerMessage::SystemNotice {
                                room_id,
                                text: String::from("You are muted in this room."),
                            },
                        );
                        continue;
                    }
                    let auth_callsign = peer.config.callsign.clone();
                    room.broadcast_control(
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
                    leave_room(&state, &rid, &pk, conn_id).await;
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
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: format!("commit signature rejected: {e}"),
                            },
                        );
                        continue;
                    }
                }
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room
                        .peers
                        .get(&auth_pk)
                        .map(|p| p.conn_id == conn_id)
                        .unwrap_or(false)
                    {
                        continue;
                    }
                    if room.round_active {
                        continue;
                    }
                    if room
                        .commit_started_at
                        .map(|t| t.elapsed() >= COMMIT_REVEAL_TIMEOUT)
                        .unwrap_or(false)
                    {
                        room.reset_commit();
                    }
                    let is_spectator = room
                        .peers
                        .get(&auth_pk)
                        .map(|p| p.config.spectator)
                        .unwrap_or(true);
                    if is_spectator && auth_pk != room.host_pubkey {
                        try_send_msg(
                            &control_tx,
                            ServerMessage::SystemNotice {
                                room_id,
                                text: String::from("Spectators cannot commit to a match seed."),
                            },
                        );
                        continue;
                    }
                    let expected = room.active_player_pubkeys();
                    if expected.is_empty() {
                        try_send_msg(
                            &control_tx,
                            ServerMessage::SystemNotice {
                                room_id,
                                text: String::from(
                                    "Need at least 1 active (non-spectator) player to start.",
                                ),
                            },
                        );
                        continue;
                    }
                    if expected.len() >= 2 {
                        let first_team = room
                            .peers
                            .get(&expected[0])
                            .map(|p| p.config.team.as_str())
                            .unwrap_or("FFA");
                        if first_team != "FFA"
                            && !first_team.is_empty()
                            && expected.iter().all(|pk| {
                                room.peers
                                    .get(pk)
                                    .map(|p| p.config.team.as_str() == first_team)
                                    .unwrap_or(false)
                            })
                        {
                            try_send_msg(
                                &control_tx,
                                ServerMessage::SystemNotice {
                                    room_id,
                                    text: String::from(
                                        "All active players are on the same team. Assign opposing teams or FFA to start.",
                                    ),
                                },
                            );
                            continue;
                        }
                    }
                    if !room.commit_started && auth_pk != room.host_pubkey {
                        try_send_msg(
                            &control_tx,
                            ServerMessage::SystemNotice {
                                room_id,
                                text: String::from("Only the host can start the match."),
                            },
                        );
                        continue;
                    }
                    if expected.contains(&auth_pk) {
                        if let Err(e) = room
                            .commit_reveal
                            .record_commit(auth_pk.clone(), commit_hex.clone())
                        {
                            try_send_msg(
                                &control_tx,
                                ServerMessage::Error {
                                    message: format!("invalid seed commit: {e}"),
                                },
                            );
                            continue;
                        }
                    }
                    if !room.commit_started || room.commit_started_at.is_none() {
                        room.commit_started_at = Some(Instant::now());
                    }
                    room.commit_started = true;
                    let all_committed = room.commit_reveal.all_committed(&expected);
                    debug!(%room_id, pubkey = %short_pk(&auth_pk), all_committed, "seed committed");
                    room.broadcast_control(
                        &ServerMessage::SeedCommitted {
                            room_id,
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
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: format!("reveal signature rejected: {e}"),
                            },
                        );
                        continue;
                    }
                }
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room
                        .peers
                        .get(&auth_pk)
                        .map(|p| p.conn_id == conn_id)
                        .unwrap_or(false)
                    {
                        continue;
                    }
                    if room
                        .commit_started_at
                        .map(|t| t.elapsed() >= COMMIT_REVEAL_TIMEOUT)
                        .unwrap_or(false)
                    {
                        room.reset_commit();
                        room.broadcast_control(
                            &ServerMessage::SystemNotice {
                                room_id,
                                text: String::from(
                                    "Seed commit-reveal timed out; handshake reset.",
                                ),
                            },
                            None,
                        );
                        continue;
                    }
                    let expected = room.active_player_pubkeys();
                    if !expected.contains(&auth_pk) {
                        continue;
                    }
                    if !room.commit_reveal.all_committed(&expected) {
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: String::from(
                                    "cannot reveal seed before all active players have committed",
                                ),
                            },
                        );
                        continue;
                    }
                    if let Err(e) = room.commit_reveal.record_reveal(&auth_pk, nonce_hex) {
                        warn!(%room_id, pubkey = %short_pk(&auth_pk), error = %e, "seed reveal mismatch");
                        if matches!(e, ProtocolError::CommitMismatch(_)) {
                            room.reset_commit();
                            room.broadcast_control(
                                &ServerMessage::SystemNotice {
                                    room_id: room_id.clone(),
                                    text: String::from(
                                        "Seed reveal mismatch; handshake reset. Please start again.",
                                    ),
                                },
                                None,
                            );
                        }
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: format!("seed reveal error: {e}"),
                            },
                        );
                        continue;
                    }
                    match room.commit_reveal.try_finalize(&expected) {
                        Ok(Some(seed)) => {
                            let seed_hex = hex::encode(seed);
                            room.round_active = true;
                            room.round_number = room.round_number.wrapping_add(1);
                            room.turn_seq = 0;
                            room.active_seed_hex = Some(seed_hex.clone());
                            room.round_input_log.clear();
                            room.shared_nexus_cells = [0u8; 16];
                            room.spectator_credits_spent.clear();
                            for peer in room.peers.values_mut() {
                                peer.alive = !peer.config.spectator;
                                peer.board_height = 0;
                                peer.last_attacker = None;
                            }
                            for pk in &expected {
                                room.scores.entry(pk.clone()).or_insert(0);
                            }
                            let starter = if !expected.is_empty() {
                                Some(
                                    expected[(room.round_number as usize) % expected.len()].clone(),
                                )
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
                            room.broadcast_control(
                                &ServerMessage::SeedAgreed {
                                    room_id: room_id.clone(),
                                    seed_hex,
                                    peers: expected,
                                },
                                None,
                            );
                            if room.turn_based_pieces > 0 {
                                if let Some(active_pk) = starter {
                                    room.broadcast_control(
                                        &ServerMessage::TurnChanged {
                                            room_id,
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
                            try_send_msg(
                                &control_tx,
                                ServerMessage::Error {
                                    message: format!("seed finalize error: {e}"),
                                },
                            );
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
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                let payload_len = serde_json::to_vec(&payload)
                    .map(|b| b.len())
                    .unwrap_or(usize::MAX);
                if payload_len > state.config.max_rtc_payload_bytes {
                    warn!(%room_id, pubkey = %short_pk(&from_pk), payload_len, "rtc signal payload exceeds limit");
                    continue;
                }
                let Ok(target_pk) = normalize_pubkey_hex(&target_pubkey) else {
                    continue;
                };
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let room = room_arc.read().await;
                    if !room
                        .peers
                        .get(&from_pk)
                        .map(|p| p.conn_id == conn_id)
                        .unwrap_or(false)
                    {
                        continue;
                    }
                    if let Some(target) = room.peers.get(&target_pk) {
                        target.send_control(ServerMessage::RtcSignal {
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
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room.round_active {
                        continue;
                    }
                    if room.turn_based_pieces > 0
                        && room.turn_owner.as_deref() != Some(auth_pk.as_str())
                    {
                        continue;
                    }
                    if let Some(p) = room.peers.get_mut(&auth_pk) {
                        if p.conn_id != conn_id || !p.alive || p.config.spectator {
                            continue;
                        }
                        p.board_height = board_height;
                    } else {
                        continue;
                    }
                    state.relayed_frames.fetch_add(1, Ordering::Relaxed);
                    let g = garbage_queued.min(24);
                    if room.round_input_log.contains_key(&auth_pk)
                        || room.round_input_log.len() < state.config.max_round_input_log_peers
                    {
                        let log_entry = room.round_input_log.entry(auth_pk.clone()).or_default();
                        if log_entry.len() < state.config.max_round_input_log_per_peer {
                            log_entry.push((tick, input_bits, g));
                        }
                    }
                    room.broadcast_input(
                        &ServerMessage::RelayInput {
                            room_id,
                            pubkey: auth_pk.clone(),
                            tick,
                            input_bits,
                            state_hash,
                            garbage_queued: g,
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
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) || lines == 0 {
                    continue;
                }
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room.round_active {
                        continue;
                    }
                    let Some(sender_peer) = room.peers.get(&auth_pk) else {
                        continue;
                    };
                    if sender_peer.conn_id != conn_id
                        || !sender_peer.alive
                        || sender_peer.config.spectator
                    {
                        continue;
                    }
                    let atk_pct = sender_peer.config.handicap_attack_pct.clamp(50, 200) as u32;
                    let scaled_lines = ((lines.min(24) * atk_pct) + 50) / 100;
                    let capped_lines = scaled_lines.clamp(1, 24);

                    let Some(chosen_pk) = room.select_target(&auth_pk, None) else {
                        continue;
                    };

                    if let Some(target_peer) = room.peers.get_mut(&chosen_pk) {
                        target_peer.last_attacker = Some(auth_pk.clone());
                        target_peer.send_control(ServerMessage::RelayAttack {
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
                if current_room.as_deref() != Some(room_id.as_str())
                    || ruleset_json.len() > MAX_RULESET_JSON_BYTES
                {
                    continue;
                }
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room
                        .peers
                        .get(&auth_pk)
                        .map(|p| p.conn_id == conn_id)
                        .unwrap_or(false)
                    {
                        continue;
                    }
                    if room.host_pubkey != auth_pk {
                        warn!(%room_id, pubkey = %short_pk(&auth_pk), "non-host attempted to update room rules");
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: String::from("only the room host can change versus rules"),
                            },
                        );
                        continue;
                    }
                    if room.round_active {
                        warn!(%room_id, pubkey = %short_pk(&auth_pk), "attempted to update room rules during active round");
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: String::from(
                                    "cannot change rules while a round is active",
                                ),
                            },
                        );
                        continue;
                    }
                    let ruleset_name: String = ruleset_name.trim().chars().take(64).collect();
                    let ruleset_hash: String = ruleset_hash.trim().chars().take(128).collect();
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
                    room.refresh_mechanic_flags();
                    room.turn_based_pieces = clamped_turn;
                    room.first_to = clamped_ft;
                    room.time_control_secs = clamped_time;
                    room.is_public = is_public;
                    room.set_topology(topo.clone());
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
                    room.broadcast_control(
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
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room
                        .peers
                        .get(&auth_pk)
                        .map(|p| p.conn_id == conn_id)
                        .unwrap_or(false)
                    {
                        continue;
                    }
                    if !room.round_active || room.turn_based_pieces == 0 {
                        continue;
                    }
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
                    let next_pk = if let Some(pos) = active_peers.iter().position(|p| p == &auth_pk)
                    {
                        active_peers[(pos + 1) % active_peers.len()].clone()
                    } else {
                        active_peers[0].clone()
                    };
                    room.turn_owner = Some(next_pk.clone());
                    room.turn_seq = room.turn_seq.wrapping_add(1);
                    let seq = room.turn_seq;
                    room.broadcast_control(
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
                let Some(room_arc) = state.get_room(&room_id).await else {
                    continue;
                };
                let mut room = room_arc.write().await;
                if !room
                    .peers
                    .get(&auth_pk)
                    .map(|p| p.conn_id == conn_id)
                    .unwrap_or(false)
                {
                    continue;
                }
                if room.host_pubkey != auth_pk {
                    warn!(%room_id, pubkey = %short_pk(&auth_pk), %command, "non-host attempted mod command");
                    try_send_msg(
                        &control_tx,
                        ServerMessage::SystemNotice {
                            room_id,
                            text: String::from("Host permission required for this command."),
                        },
                    );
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
                        room.spectator_credits_spent.clear();
                        room.scores.clear();
                        room.reset_commit();
                        room.broadcast_control(
                            &ServerMessage::MatchAborted {
                                room_id,
                                reason: String::from("Host aborted the match."),
                            },
                            None,
                        );
                    }
                    "kick" | "ban" => {
                        let Some(q) = target.as_deref() else {
                            continue;
                        };
                        let Some(target_pk) = room.resolve_target(q) else {
                            try_send_msg(
                                &control_tx,
                                ServerMessage::SystemNotice {
                                    room_id,
                                    text: format!("Player '{q}' not found."),
                                },
                            );
                            continue;
                        };
                        if target_pk == auth_pk {
                            continue;
                        }
                        if command == "ban" {
                            if room.banned.len() >= state.config.max_banned_per_room
                                && !room.banned.contains(&target_pk)
                            {
                                try_send_msg(
                                    &control_tx,
                                    ServerMessage::SystemNotice {
                                        room_id,
                                        text: String::from("Room ban list is full."),
                                    },
                                );
                                continue;
                            }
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
                            removed.send_control(ServerMessage::Kicked {
                                room_id: room_id.clone(),
                                reason: if command == "ban" {
                                    String::from("You were banned by the host.")
                                } else {
                                    String::from("You were kicked by the host.")
                                },
                            });
                            removed.close_socket();

                            room.scores.remove(&target_pk);
                            room.per_player_rulesets.remove(&target_pk);
                            room.broadcast_control(
                                &ServerMessage::PeerLeft {
                                    room_id: room_id.clone(),
                                    pubkey: target_pk.clone(),
                                },
                                None,
                            );
                            room.broadcast_control(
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
                            } else if removed.alive && !removed.config.spectator {
                                let remaining_active = room
                                    .peers
                                    .values()
                                    .filter(|p| !p.config.spectator)
                                    .count();
                                let audit_snap = room.resolve_elimination(
                                    &target_pk,
                                    remaining_active <= 1,
                                    None,
                                );
                                drop(room);
                                maybe_spawn_audit(&state, audit_snap);
                            }
                        }
                    }
                    "unban" => {
                        if let Some(q) = target.as_deref() {
                            let q_low = q.trim().to_lowercase();
                            if q_low.is_empty() {
                                continue;
                            }
                            room.banned
                                .retain(|pk| !pk.to_lowercase().starts_with(&q_low));
                            info!(%room_id, host = %short_pk(&auth_pk), target = q, "unbanned player");
                            room.broadcast_control(
                                &ServerMessage::SystemNotice {
                                    room_id,
                                    text: format!("Unbanned '{q}'."),
                                },
                                None,
                            );
                        }
                    }
                    "mute" | "unmute" => {
                        let Some(q) = target.as_deref() else {
                            continue;
                        };
                        let Some(target_pk) = room.resolve_target(q) else {
                            try_send_msg(
                                &control_tx,
                                ServerMessage::SystemNotice {
                                    room_id,
                                    text: format!("Player '{q}' not found."),
                                },
                            );
                            continue;
                        };
                        let name = room
                            .peers
                            .get(&target_pk)
                            .map(|p| p.config.callsign.clone())
                            .unwrap_or_else(|| target_pk.clone());
                        if command == "mute" {
                            if room.muted.len() < state.config.max_muted_per_room {
                                room.muted.insert(target_pk.clone());
                            }
                        } else {
                            room.muted.remove(&target_pk);
                        }
                        info!(%room_id, host = %short_pk(&auth_pk), action = %command, target = %short_pk(&target_pk), callsign = %name, "mute status changed");
                        room.broadcast_control(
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
                        let Some(q) = target.as_deref() else {
                            continue;
                        };
                        let Some(target_pk) = room.resolve_target(q) else {
                            try_send_msg(
                                &control_tx,
                                ServerMessage::SystemNotice {
                                    room_id,
                                    text: format!("Player '{q}' not found."),
                                },
                            );
                            continue;
                        };
                        room.host_pubkey = target_pk.clone();
                        info!(%room_id, old_host = %short_pk(&auth_pk), new_host = %short_pk(&target_pk), "host transferred");
                        room.broadcast_control(
                            &ServerMessage::HostChanged {
                                room_id,
                                host_pubkey: target_pk,
                            },
                            None,
                        );
                    }
                    "spectate" | "play" | "set_spectator" => {
                        if room.round_active {
                            try_send_msg(
                                &control_tx,
                                ServerMessage::SystemNotice {
                                    room_id,
                                    text: String::from(
                                        "Cannot change spectator status during an active round.",
                                    ),
                                },
                            );
                            continue;
                        }
                        let Some(q) = target.as_deref() else {
                            continue;
                        };
                        let Some(target_pk) = room.resolve_target(q) else {
                            try_send_msg(
                                &control_tx,
                                ServerMessage::SystemNotice {
                                    room_id,
                                    text: format!("Player '{q}' not found."),
                                },
                            );
                            continue;
                        };
                        let updated_cfg = if let Some(tp) = room.peers.get_mut(&target_pk) {
                            let new_spec = match command.as_str() {
                                "spectate" => true,
                                "play" => false,
                                _ => !tp.config.spectator,
                            };
                            tp.config.spectator = new_spec;
                            tp.alive = !new_spec;
                            Some(tp.config.clone())
                        } else {
                            None
                        };
                        if let Some(cfg) = updated_cfg {
                            room.reset_commit();
                            room.broadcast_control(
                                &ServerMessage::PlayerConfigUpdated {
                                    room_id,
                                    pubkey: target_pk,
                                    config: cfg,
                                },
                                None,
                            );
                        }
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
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let audit_snap = {
                        let mut room = room_arc.write().await;
                        if !room.round_active {
                            continue;
                        }
                        let Some(p) = room.peers.get_mut(&auth_pk) else {
                            continue;
                        };
                        if p.conn_id != conn_id || !p.alive || p.config.spectator {
                            continue;
                        }
                        p.alive = false;
                        room.resolve_elimination(&auth_pk, false, None)
                    };
                    maybe_spawn_audit(&state, audit_snap);
                }
            }

            ClientMessage::MatchmakingJoin {
                pubkey,
                player_config,
                queue_id,
            } => {
                let pubkey = match normalize_pubkey_hex(&pubkey) {
                    Ok(pk) => pk,
                    Err(e) => {
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: format!("invalid pubkey: {e}"),
                            },
                        );
                        continue;
                    }
                };
                if let (Some(old_r), Some(old_pk)) = (current_room.take(), current_pubkey.take()) {
                    leave_room(&state, &old_r, &old_pk, conn_id).await;
                }
                let cfg = sanitize_player_config(player_config.unwrap_or_default());
                let queue_def = state.matchmaking_rules.resolve_queue(queue_id.as_deref()).clone();
                let player_mu = {
                    let lb = state.leaderboard.read().await;
                    lb.get(&pubkey)
                        .map(|r| r.mu)
                        .unwrap_or(queue_def.rating_system.initial_mu)
                };

                let matched = {
                    let mut mm = state.matchmaking_queue.write().await;
                    // Max 1 ticket per connection or pubkey
                    mm.retain(|t| {
                        t.conn_id != conn_id && t.pubkey != pubkey && !t.control_tx.is_closed()
                    });
                    let found = try_match_pair(
                        &queue_def.id,
                        &mut mm,
                        &queue_def,
                        player_mu,
                        Instant::now(),
                    );
                    if found.is_none() {
                        if mm.len() >= state.config.max_matchmaking_queue {
                            state.active_mm_queue.store(mm.len(), Ordering::Relaxed);
                            try_send_msg(
                                &control_tx,
                                ServerMessage::Error {
                                    message: String::from("Matchmaking queue is full."),
                                },
                            );
                            continue;
                        }
                        mm.push_back(MatchmakingTicket {
                            conn_id,
                            pubkey: pubkey.clone(),
                            queue_id: queue_def.id.clone(),
                            rating_mu: player_mu,
                            queued_at: Instant::now(),
                            control_tx: control_tx.clone(),
                            _config: cfg,
                        });
                        info!(
                            pubkey = %short_pk(&pubkey),
                            conn_id,
                            queue_id = %queue_def.id,
                            queue_len = mm.len(),
                            "queued for matchmaking"
                        );
                        current_pubkey = Some(pubkey.clone());
                        try_send_msg(
                            &control_tx,
                            ServerMessage::SystemNotice {
                                room_id: String::from("MATCHMAKING"),
                                text: format!("Queued for {}...", queue_def.name),
                            },
                        );
                    }
                    state.active_mm_queue.store(mm.len(), Ordering::Relaxed);
                    found
                };

                if let Some(opponent) = matched {
                    let prefix = if queue_def.rating_system.model == "glicko2" {
                        "RANKED"
                    } else {
                        "CASUAL"
                    };
                    let room_id = format!("{prefix}-{}", random_hex(4).to_uppercase());
                    let created = {
                        let mut rooms = state.rooms.write().await;
                        if rooms.len() < state.config.max_rooms {
                            rooms.insert(
                                room_id.clone(),
                                Arc::new(RwLock::new(Room::new_matched_room(
                                    room_id.clone(),
                                    opponent.pubkey.clone(),
                                    pubkey.clone(),
                                    &queue_def,
                                ))),
                            );
                            state.active_rooms.store(rooms.len(), Ordering::Relaxed);
                            true
                        } else {
                            false
                        }
                    };
                    if !created {
                        let msg = String::from("Matchmaking failed: server room capacity reached.");
                        try_send_msg(
                            &opponent.control_tx,
                            ServerMessage::Error {
                                message: msg.clone(),
                            },
                        );
                        try_send_msg(&control_tx, ServerMessage::Error { message: msg });
                        continue;
                    }
                    info!(
                        %room_id,
                        queue_id = %queue_def.id,
                        player_a = %short_pk(&opponent.pubkey),
                        player_b = %short_pk(&pubkey),
                        "matchmaking pair created"
                    );
                    let match_found = ServerMessage::MatchFound {
                        room_id: room_id.clone(),
                        ruleset_name: queue_def.name.clone(),
                        first_to: queue_def.first_to,
                    };
                    try_send_msg(&opponent.control_tx, match_found.clone());
                    try_send_msg(&control_tx, match_found);
                    let notice = format!(
                        "{} Matched! Join room {room_id} (FT{})",
                        queue_def.name, queue_def.first_to
                    );
                    try_send_msg(
                        &opponent.control_tx,
                        ServerMessage::SystemNotice {
                            room_id: room_id.clone(),
                            text: notice.clone(),
                        },
                    );
                    try_send_msg(
                        &control_tx,
                        ServerMessage::SystemNotice {
                            room_id,
                            text: notice,
                        },
                    );
                }
            }

            ClientMessage::MatchmakingCancel { pubkey: _ } => {
                let mut mm = state.matchmaking_queue.write().await;
                let before = mm.len();
                mm.retain(|t| t.conn_id != conn_id);
                state.active_mm_queue.store(mm.len(), Ordering::Relaxed);
                if mm.len() != before {
                    info!(conn_id, queue_len = mm.len(), "left matchmaking queue");
                }
            }

            ClientMessage::SetPlayerRuleset {
                room_id,
                target_pubkey,
                ruleset_json,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                if ruleset_json.as_ref().map(|s| s.len()).unwrap_or(0) > MAX_RULESET_JSON_BYTES {
                    continue;
                }
                let Ok(target_pk) = normalize_pubkey_hex(&target_pubkey) else {
                    continue;
                };
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room
                        .peers
                        .get(&auth_pk)
                        .map(|p| p.conn_id == conn_id)
                        .unwrap_or(false)
                    {
                        continue;
                    }
                    if room.host_pubkey != auth_pk || !room.peers.contains_key(&target_pk) {
                        continue;
                    }
                    if room.round_active {
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: String::from(
                                    "cannot change player ruleset while a round is active",
                                ),
                            },
                        );
                        continue;
                    }
                    if let Some(ref js) = ruleset_json {
                        room.per_player_rulesets
                            .insert(target_pk.clone(), js.clone());
                    } else {
                        room.per_player_rulesets.remove(&target_pk);
                    }
                    room.broadcast_control(
                        &ServerMessage::PlayerRulesetUpdated {
                            room_id,
                            target_pubkey: target_pk,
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
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room.round_active || !room.ew_enabled {
                        continue;
                    }
                    let now = Instant::now();
                    {
                        let Some(sender_peer) = room.peers.get_mut(&auth_pk) else {
                            continue;
                        };
                        if sender_peer.conn_id != conn_id
                            || !sender_peer.alive
                            || sender_peer.config.spectator
                        {
                            continue;
                        }
                        if sender_peer
                            .last_ew_pulse
                            .map(|t| now.duration_since(t) < EW_COOLDOWN)
                            .unwrap_or(false)
                        {
                            continue;
                        }
                        sender_peer.last_ew_pulse = Some(now);
                    }
                    if let Some(tpk) = room.select_target(&auth_pk, target_pubkey.as_deref()) {
                        if let Some(tp) = room.peers.get_mut(&tpk) {
                            tp.last_attacker = Some(auth_pk.clone());
                            tp.send_control(ServerMessage::EwPulseReceived {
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
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room.round_active || !room.chrono_enabled {
                        continue;
                    }
                    let now = Instant::now();
                    {
                        let Some(sender_peer) = room.peers.get_mut(&auth_pk) else {
                            continue;
                        };
                        if sender_peer.conn_id != conn_id
                            || !sender_peer.alive
                            || sender_peer.config.spectator
                        {
                            continue;
                        }
                        if sender_peer
                            .last_chrono_ripple
                            .map(|t| now.duration_since(t) < CHRONO_COOLDOWN)
                            .unwrap_or(false)
                        {
                            continue;
                        }
                        sender_peer.last_chrono_ripple = Some(now);
                    }
                    if let Some(tpk) = room.select_target(&auth_pk, target_pubkey.as_deref()) {
                        if let Some(tp) = room.peers.get_mut(&tpk) {
                            tp.last_attacker = Some(auth_pk.clone());
                            tp.send_control(ServerMessage::ChronoRippleReceived {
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
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) || mx >= 4 || my >= 4 {
                    continue;
                }
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room.round_active || !room.nexus_enabled {
                        continue;
                    }
                    let idx = (my as usize) * 4 + (mx as usize);
                    if room.shared_nexus_cells[idx] != 0 {
                        continue;
                    }
                    let now = Instant::now();
                    let sender_team = {
                        let Some(p) = room.peers.get_mut(&auth_pk) else {
                            continue;
                        };
                        if p.conn_id != conn_id || !p.alive || p.config.spectator {
                            continue;
                        }
                        if p.last_nexus_stamp
                            .map(|t| now.duration_since(t) < NEXUS_COOLDOWN)
                            .unwrap_or(false)
                        {
                            continue;
                        }
                        p.last_nexus_stamp = Some(now);
                        p.config.team.clone()
                    };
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
                    let det = if bonus > 0 {
                        Some(auth_pk.clone())
                    } else {
                        None
                    };
                    let cells = room.shared_nexus_cells.to_vec();
                    room.broadcast_control(
                        &ServerMessage::SharedNexusUpdated {
                            room_id: room_id.clone(),
                            cells,
                            detonated_by: det,
                            bonus_attack: bonus,
                        },
                        None,
                    );
                    if bonus > 0 {
                        let enemy_pks: Vec<String> = room
                            .peers
                            .iter()
                            .filter(|(pk, peer)| {
                                room.is_valid_enemy(&auth_pk, &sender_team, pk, peer)
                            })
                            .map(|(pk, _)| pk.clone())
                            .collect();
                        for epk in enemy_pks {
                            if let Some(peer) = room.peers.get_mut(&epk) {
                                peer.last_attacker = Some(auth_pk.clone());
                                peer.send_control(ServerMessage::RelayAttack {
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
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                let now = Instant::now();
                if last_catchup
                    .map(|t| now.duration_since(t) < CATCHUP_COOLDOWN)
                    .unwrap_or(false)
                {
                    continue;
                }
                last_catchup = Some(now);
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let room = room_arc.read().await;
                    if !room.round_active {
                        continue;
                    }
                    if !room
                        .peers
                        .get(&auth_pk)
                        .map(|p| p.conn_id == conn_id)
                        .unwrap_or(false)
                    {
                        continue;
                    }
                    if let Some(ref seed) = room.active_seed_hex {
                        try_send_msg(
                            &control_tx,
                            ServerMessage::SpectateCatchup {
                                room_id,
                                seed_hex: seed.clone(),
                                ruleset_json: room.ruleset_json.clone(),
                                peer_inputs: room.round_input_log.clone(),
                                active_turn_pubkey: room.turn_owner.clone(),
                            },
                        );
                    }
                }
            }

            ClientMessage::SpectatorMutatorBid {
                room_id,
                effect_id,
                target_tick,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) {
                    continue;
                }
                if !ALLOWED_MUTATOR_EFFECTS.contains(&effect_id.as_str()) {
                    try_send_msg(
                        &control_tx,
                        ServerMessage::Error {
                            message: String::from("Invalid spectator mutator effect_id."),
                        },
                    );
                    continue;
                }
                let clamped_tick = target_tick.clamp(1, 600);
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room.round_active {
                        continue;
                    }
                    let callsign = {
                        let Some(peer) = room.peers.get(&auth_pk) else {
                            continue;
                        };
                        if peer.conn_id != conn_id || !peer.config.spectator {
                            continue;
                        }
                        peer.config.callsign.clone()
                    };
                    let spent = room.spectator_credits_spent.entry(auth_pk.clone()).or_insert(0);
                    if *spent >= INITIAL_SPECTATOR_CREDITS {
                        try_send_msg(
                            &control_tx,
                            ServerMessage::SystemNotice {
                                room_id,
                                text: String::from("No spectator credits remaining this round."),
                            },
                        );
                        continue;
                    }
                    *spent += 1;
                    room.broadcast_control(
                        &ServerMessage::SpectatorMutatorScheduled {
                            room_id,
                            from_callsign: callsign,
                            effect_id,
                            target_tick: clamped_tick,
                        },
                        None,
                    );
                }
            }

            ClientMessage::ShadowInputBatch { room_id, entries } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str()) || entries.is_empty() {
                    continue;
                }
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let mut room = room_arc.write().await;
                    if !room.round_active {
                        continue;
                    }
                    let valid_peer = room
                        .peers
                        .get(&auth_pk)
                        .map(|p| p.conn_id == conn_id && p.alive && !p.config.spectator)
                        .unwrap_or(false);
                    if !valid_peer {
                        continue;
                    }
                    if room.round_input_log.contains_key(&auth_pk)
                        || room.round_input_log.len() < state.config.max_round_input_log_peers
                    {
                        let log_entry = room.round_input_log.entry(auth_pk).or_default();
                        for (tick, input_bits, garbage_queued) in
                            entries.into_iter().take(MAX_SHADOW_BATCH_ENTRIES)
                        {
                            if log_entry.len() >= state.config.max_round_input_log_per_peer {
                                break;
                            }
                            log_entry.push((tick, input_bits, garbage_queued.min(24)));
                        }
                    }
                }
            }

            ClientMessage::RelayCommand {
                room_id,
                tick,
                command_json,
            } => {
                let Some(auth_pk) = current_pubkey.clone() else {
                    continue;
                };
                if current_room.as_deref() != Some(room_id.as_str())
                    || command_json.len() > MAX_RELAY_COMMAND_JSON_BYTES
                {
                    continue;
                }
                let cmd: DeterministicCommand = match serde_json::from_str(&command_json) {
                    Ok(c) => c,
                    Err(e) => {
                        try_send_msg(
                            &control_tx,
                            ServerMessage::Error {
                                message: format!("invalid deterministic command: {e}"),
                            },
                        );
                        continue;
                    }
                };
                if let Some(room_arc) = state.get_room(&room_id).await {
                    let room = room_arc.read().await;
                    if !room.round_active {
                        continue;
                    }
                    let valid_peer = room
                        .peers
                        .get(&auth_pk)
                        .map(|p| p.conn_id == conn_id && p.alive && !p.config.spectator)
                        .unwrap_or(false);
                    if !valid_peer {
                        continue;
                    }
                    let allowed = match cmd {
                        DeterministicCommand::EwPulse { .. } => room.ew_enabled,
                        DeterministicCommand::ChronoFork
                        | DeterministicCommand::ChronoCollapse { .. } => room.chrono_enabled,
                        DeterministicCommand::NexusStamp { .. } => room.nexus_enabled,
                        DeterministicCommand::EconomyBuy { .. }
                        | DeterministicCommand::EconomyShort
                        | DeterministicCommand::SpectatorMutator { .. } => true,
                    };
                    if !allowed {
                        continue;
                    }
                    room.broadcast_control(
                        &ServerMessage::RelayCommand {
                            room_id,
                            from_pubkey: auth_pk,
                            tick,
                            command_json,
                        },
                        None,
                    );
                }
            }
        }
    }

    // Cleanup matchmaking ticket bound to this connection
    {
        let mut mm = state.matchmaking_queue.write().await;
        mm.retain(|t| t.conn_id != conn_id);
        state.active_mm_queue.store(mm.len(), Ordering::Relaxed);
    }

    let disconnect_room = current_room.clone();
    let disconnect_pk = current_pubkey.clone();
    if let (Some(room_id), Some(pubkey)) = (current_room, current_pubkey) {
        leave_room(&state, &room_id, &pubkey, conn_id).await;
    }

    let active = state
        .active_ws
        .fetch_sub(1, Ordering::Relaxed)
        .saturating_sub(1);
    info!(
        %peer_addr,
        conn_id,
        room_id = disconnect_room.as_deref().unwrap_or("-"),
        pubkey = disconnect_pk.as_deref().map(short_pk).unwrap_or("-"),
        active_ws = active,
        "websocket disconnected"
    );
    let _ = conn_shutdown_tx.send(true);
    let _ = writer.await;
}

pub async fn leave_room(state: &Arc<AppState>, room_id: &str, pubkey: &str, conn_id: u64) {
    let mut rooms = state.rooms.write().await;
    let Some(room_arc) = rooms.get(room_id).cloned() else {
        return;
    };
    let mut room = room_arc.write().await;

    // Only remove peer if this exact connection owns the pubkey slot (prevents ghost disconnect)
    let owns_slot = room
        .peers
        .get(pubkey)
        .map(|p| p.conn_id == conn_id)
        .unwrap_or(false);
    if !owns_slot {
        return;
    }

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

    // Deterministic host migration if host left (MUST happen before resolve_elimination)
    if room.host_pubkey == pubkey {
        if let Some(next_host) = room.peer_pubkeys().into_iter().next() {
            info!(
                %room_id,
                old_host = %short_pk(pubkey),
                new_host = %short_pk(&next_host),
                "host migrated"
            );
            room.host_pubkey = next_host.clone();
            room.broadcast_control(
                &ServerMessage::HostChanged {
                    room_id: room_id.to_string(),
                    host_pubkey: next_host,
                },
                None,
            );
        }
    }

    let audit_snap = if was_active && was_alive_player {
        room.resolve_elimination(pubkey, true, Some(&departed_name))
    } else {
        None
    };

    room.broadcast_control(
        &ServerMessage::PeerLeft {
            room_id: room_id.to_string(),
            pubkey: pubkey.to_string(),
        },
        None,
    );

    if room.peers.is_empty() {
        info!(%room_id, "room closed (empty)");
        drop(room);
        rooms.remove(room_id);
        state.active_rooms.store(rooms.len(), Ordering::Relaxed);
    } else {
        drop(room);
    }
    drop(rooms);
    maybe_spawn_audit(state, audit_snap);
}
