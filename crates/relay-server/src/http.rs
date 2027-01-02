use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use alt_f_tetra_protocol::{FederationRoomsResponse, RoomSummary};
use axum::extract::{ConnectInfo, DefaultBodyLimit, State};
use axum::http::HeaderValue;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use tower_http::cors::{AllowOrigin, Any, CorsLayer};
use tower_http::trace::TraceLayer;
use tracing::{debug, info, warn};

use crate::matchmaking::top_leaderboard;
use crate::state::{AppState, FrontierBountyRecord};
use crate::ws::ws_handler;

const MAX_HTTP_BODY_BYTES: usize = 64 * 1024;
const MAX_UPVOTERS_PER_BOUNTY: usize = 4_096;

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

pub fn build_router(state: Arc<AppState>) -> Router {
    let cors = if state.config.cors_origins.is_empty() {
        CorsLayer::new()
            .allow_origin(Any)
            .allow_methods(Any)
            .allow_headers(Any)
    } else {
        let origins: Vec<HeaderValue> = state
            .config
            .cors_origins
            .iter()
            .filter_map(|o| HeaderValue::from_str(o).ok())
            .collect();
        CorsLayer::new()
            .allow_origin(AllowOrigin::list(origins))
            .allow_methods(Any)
            .allow_headers(Any)
    };

    Router::new()
        .route("/", get(health_handler))
        .route("/health", get(health_handler))
        .route("/metrics", get(metrics_handler))
        .route("/rooms/public", get(federation_rooms_handler))
        .route("/federation/rooms", get(federation_rooms_handler))
        .route(
            "/api/frontier",
            get(list_frontier_bounties_handler).post(publish_frontier_bounty_handler),
        )
        .route("/api/frontier/upvote", post(upvote_frontier_bounty_handler))
        .route("/api/queues", get(queues_handler))
        .route("/api/leaderboard", get(leaderboard_handler))
        .route("/api/receipts/recent", get(recent_receipts_handler))
        .route("/ws", get(ws_handler))
        .layer(DefaultBodyLimit::max(MAX_HTTP_BODY_BYTES))
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .with_state(state)
}

pub async fn health_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let local_rooms = state.active_rooms.load(Ordering::Relaxed);
    let bounties = state.active_bounties.load(Ordering::Relaxed);
    Json(serde_json::json!({
        "status": "ok",
        "server_id": state.config.server_id,
        "local_rooms": local_rooms,
        "frontier_bounties": bounties,
        "peer_servers": state.config.peer_urls.len(),
    }))
}

pub async fn metrics_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let rooms_count = state.active_rooms.load(Ordering::Relaxed);
    let mm_count = state.active_mm_queue.load(Ordering::Relaxed);
    let ws_count = state.active_ws.load(Ordering::Relaxed);
    let frames = state.relayed_frames.load(Ordering::Relaxed);
    format!(
        "# TYPE alt_f_tetra_active_rooms gauge\nalt_f_tetra_active_rooms {rooms_count}\n\
         # TYPE alt_f_tetra_active_ws_connections gauge\nalt_f_tetra_active_ws_connections {ws_count}\n\
         # TYPE alt_f_tetra_matchmaking_queue gauge\nalt_f_tetra_matchmaking_queue {mm_count}\n\
         # TYPE alt_f_tetra_relayed_frames_total counter\nalt_f_tetra_relayed_frames_total {frames}\n"
    )
}

fn memetic_rank_score(r: &FrontierBountyRecord) -> i64 {
    let clear_pct = if r.attempts > 0 {
        (r.clears * 100) / r.attempts
    } else {
        50
    };
    let sweet_spot_bonus = if (15..=60).contains(&clear_pct) { 10 } else { 2 };
    (r.upvotes as i64) * 3 + sweet_spot_bonus + (r.attempts.min(20) as i64)
}

async fn list_frontier_bounties_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let mut list: Vec<FrontierBountyRecord> = state
        .frontier_bounties
        .read()
        .await
        .values()
        .cloned()
        .collect();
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
    if !guard.contains_key(&key) && guard.len() >= state.config.max_frontier_bounties {
        warn!(seed_code = %key, max = state.config.max_frontier_bounties, "rejected frontier bounty: registry full");
        return Json(serde_json::json!({ "ok": false, "error": "bounty registry full" }));
    }
    let is_new = !guard.contains_key(&key);
    let bounty = {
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
        entry.clone()
    };
    if is_new {
        state.active_bounties.store(guard.len(), Ordering::Relaxed);
    }
    info!(
        seed_code = %bounty.seed_code,
        world_name = %bounty.world_name,
        discoverer = %bounty.discoverer,
        cleared = req.cleared,
        attempts = bounty.attempts,
        clears = bounty.clears,
        "frontier bounty updated"
    );
    Json(serde_json::json!({ "ok": true, "bounty": bounty }))
}

async fn upvote_frontier_bounty_handler(
    ConnectInfo(peer_addr): ConnectInfo<SocketAddr>,
    State(state): State<Arc<AppState>>,
    Json(req): Json<UpvoteFrontierReq>,
) -> impl IntoResponse {
    let key = req.seed_code.trim().to_uppercase();
    if key.is_empty() || key.len() > 48 {
        return Json(serde_json::json!({ "ok": false, "error": "invalid seed_code" }));
    }

    if !state.frontier_bounties.read().await.contains_key(&key) {
        debug!(seed_code = %key, "frontier bounty upvote for unknown seed_code");
        return Json(serde_json::json!({ "ok": false, "error": "not found" }));
    }

    let voter = peer_addr.ip().to_string();
    {
        let mut upvoters = state.frontier_upvoters.write().await;
        let voters_for_seed = upvoters.entry(key.clone()).or_default();
        if voters_for_seed.contains(&voter) {
            return Json(serde_json::json!({ "ok": false, "error": "already upvoted" }));
        }
        if voters_for_seed.len() >= MAX_UPVOTERS_PER_BOUNTY {
            return Json(serde_json::json!({ "ok": false, "error": "upvote cap reached" }));
        }
        voters_for_seed.insert(voter);
    }

    let mut guard = state.frontier_bounties.write().await;
    if let Some(entry) = guard.get_mut(&key) {
        entry.upvotes = entry.upvotes.saturating_add(1);
        debug!(seed_code = %key, upvotes = entry.upvotes, "frontier bounty upvoted");
        return Json(serde_json::json!({ "ok": true, "upvotes": entry.upvotes }));
    }
    Json(serde_json::json!({ "ok": false, "error": "not found" }))
}

pub async fn federation_rooms_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let room_arcs: Vec<Arc<tokio::sync::RwLock<crate::room::Room>>> = {
        let guard = state.rooms.read().await;
        guard.values().cloned().collect()
    };

    let mut rooms: Vec<RoomSummary> = Vec::new();
    for room_arc in room_arcs {
        let r = room_arc.read().await;
        if r.is_public {
            rooms.push(RoomSummary {
                room_id: r.room_id.clone(),
                ruleset_hash: r.ruleset_hash.clone(),
                ruleset_name: r.ruleset_name.clone(),
                player_count: r.peers.len(),
                max_players: r.max_players,
                host_server: state.config.server_id.clone(),
            });
        }
    }

    let ttl = Duration::from_secs(state.config.federation_peer_ttl_secs);
    {
        let fed = state.federated_rooms.read().await;
        for entry in fed.values() {
            if entry.updated_at.elapsed() <= ttl {
                rooms.extend(entry.rooms.iter().cloned());
            }
        }
    }

    Json(FederationRoomsResponse {
        server_id: state.config.server_id.clone(),
        rooms,
    })
}

pub async fn queues_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let mut counts: HashMap<String, usize> = HashMap::new();
    {
        let mm = state.matchmaking_queue.read().await;
        for ticket in mm.iter() {
            if !ticket.control_tx.is_closed() {
                *counts.entry(ticket.queue_id.clone()).or_insert(0) += 1;
            }
        }
    }
    let queues: Vec<serde_json::Value> = state
        .matchmaking_rules
        .queues
        .iter()
        .map(|q| {
            let live_players = counts.get(&q.id).copied().unwrap_or(0);
            serde_json::json!({
                "id": q.id,
                "name": q.name,
                "description": q.description,
                "match_spec": q.match_spec,
                "first_to": q.first_to,
                "max_players": q.max_players,
                "rating_system": q.rating_system,
                "match_window": q.match_window,
                "anti_cheat": q.anti_cheat,
                "queued_players": live_players,
            })
        })
        .collect();
    Json(serde_json::json!({
        "schema_version": state.matchmaking_rules.schema_version,
        "queues": queues,
    }))
}

pub async fn leaderboard_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let entries = {
        let lb = state.leaderboard.read().await;
        top_leaderboard(&lb, 50)
    };
    Json(serde_json::json!({
        "players": entries,
    }))
}

pub async fn recent_receipts_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let receipts: Vec<_> = {
        let guard = state.recent_receipts.read().await;
        guard.iter().rev().cloned().collect()
    };
    Json(serde_json::json!({
        "server_pubkey_hex": state.server_identity.pubkey_hex(),
        "receipts": receipts,
    }))
}
