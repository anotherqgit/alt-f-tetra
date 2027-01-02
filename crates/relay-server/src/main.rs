mod config;
mod federation;
mod http;
mod room;
mod state;
mod ws;

use std::net::SocketAddr;
use std::sync::Arc;

use tracing::info;
use tracing_subscriber::EnvFilter;

use crate::config::ServerConfig;
use crate::federation::run_federation_gossip;
use crate::http::build_router;
use crate::state::AppState;

async fn shutdown_signal(shutdown_tx: tokio::sync::watch::Sender<bool>) {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sigterm) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sigterm.recv().await;
        } else {
            std::future::pending::<()>().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {
            info!("received SIGINT; initiating graceful shutdown");
        }
        _ = terminate => {
            info!("received SIGTERM; initiating graceful shutdown");
        }
    }

    let _ = shutdown_tx.send(true);
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let env_filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("alt_f_tetra_relay_server=info,tower_http=info"));
    tracing_subscriber::fmt()
        .with_env_filter(env_filter)
        .with_target(true)
        .init();

    let cfg = ServerConfig::from_env_and_args();
    let addr: SocketAddr = cfg
        .bind_addr
        .parse()
        .map_err(|e| format!("invalid --bind address '{}': {e}", cfg.bind_addr))?;

    let server_id = cfg.server_id.clone();
    let peers_display = if cfg.peer_urls.is_empty() {
        String::from("none")
    } else {
        cfg.peer_urls.join(", ")
    };

    let state = Arc::new(AppState::new(cfg));
    let gossip_handle = tokio::spawn(run_federation_gossip(state.clone()));

    let app = build_router(state.clone());
    info!(
        %server_id,
        %addr,
        ws_url = %format!("ws://{addr}/ws"),
        federation_url = %format!("http://{addr}/federation/rooms"),
        peers = %peers_display,
        "Alt-F-Tetra relay-server listening"
    );

    let listener = tokio::net::TcpListener::bind(addr).await?;
    let shutdown_tx = state.shutdown_tx.clone();
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal(shutdown_tx))
    .await?;

    let _ = gossip_handle.await;
    info!("Alt-F-Tetra relay-server stopped cleanly");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use alt_f_tetra_protocol::PlayerConfig;
    use axum::extract::State;
    use axum::response::IntoResponse;
    use std::sync::atomic::Ordering;
    use tokio::sync::{mpsc, watch, RwLock};

    use crate::http::{federation_rooms_handler, health_handler, metrics_handler};
    use crate::room::{PeerConn, Room, INITIAL_SPECTATOR_CREDITS};
    use crate::ws::leave_room;

    fn test_peer(conn_id: u64, spectator: bool) -> (PeerConn, watch::Receiver<bool>) {
        let (control_tx, _control_rx) = mpsc::channel(16);
        let (input_tx, _input_rx) = mpsc::channel(16);
        let (shutdown_tx, shutdown_rx) = watch::channel(false);
        let mut cfg = PlayerConfig::default();
        cfg.spectator = spectator;
        (
            PeerConn {
                conn_id,
                control_tx,
                input_tx,
                shutdown_tx,
                config: cfg,
                board_height: 0,
                last_attacker: None,
                alive: !spectator,
                spectator_credits: INITIAL_SPECTATOR_CREDITS,
                last_ew_pulse: None,
                last_chrono_ripple: None,
                last_nexus_stamp: None,
            },
            shutdown_rx,
        )
    }

    #[tokio::test]
    async fn federation_health_and_metrics_endpoints_work() {
        let mut cfg = ServerConfig::default();
        cfg.server_id = String::from("node-a");
        let state = Arc::new(AppState::new(cfg));

        let pk1 = "a".repeat(64);
        let (peer, _rx) = test_peer(1, false);
        let mut room = Room::new(
            String::from("room-1"),
            pk1.clone(),
            String::from("abc123"),
            String::from("Standard Modern"),
            None,
        );
        room.is_public = true;
        room.peers.insert(pk1, peer);

        {
            let mut rooms = state.rooms.write().await;
            rooms.insert(String::from("room-1"), Arc::new(RwLock::new(room)));
            state.active_rooms.store(rooms.len(), Ordering::Relaxed);
        }

        let resp = federation_rooms_handler(State(state.clone()))
            .await
            .into_response();
        assert_eq!(resp.status(), axum::http::StatusCode::OK);

        let health = health_handler(State(state.clone())).await.into_response();
        assert_eq!(health.status(), axum::http::StatusCode::OK);

        let metrics = metrics_handler(State(state)).await.into_response();
        assert_eq!(metrics.status(), axum::http::StatusCode::OK);
    }

    #[tokio::test]
    async fn leave_room_ignores_stale_conn_id() {
        let state = Arc::new(AppState::new(ServerConfig::default()));
        let pk1 = "b".repeat(64);
        let (peer_new, _rx) = test_peer(2, false);
        let mut room = Room::new(
            String::from("room-2"),
            pk1.clone(),
            String::from("abc123"),
            String::from("Standard Modern"),
            None,
        );
        room.peers.insert(pk1.clone(), peer_new);
        {
            let mut rooms = state.rooms.write().await;
            rooms.insert(String::from("room-2"), Arc::new(RwLock::new(room)));
            state.active_rooms.store(rooms.len(), Ordering::Relaxed);
        }

        // Stale conn_id=1 must NOT evict active conn_id=2
        leave_room(&state, "room-2", &pk1, 1).await;
        assert_eq!(state.active_rooms.load(Ordering::Relaxed), 1);

        // Matching conn_id=2 removes peer and closes empty room
        leave_room(&state, "room-2", &pk1, 2).await;
        assert_eq!(state.active_rooms.load(Ordering::Relaxed), 0);
    }
}
