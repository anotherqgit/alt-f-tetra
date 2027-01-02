mod audit;
mod config;
mod federation;
mod http;
mod matchmaking;
mod room;
mod state;
mod ws;

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use tracing::{debug, info};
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
    let reaper_state = state.clone();
    let reaper_handle = tokio::spawn(async move {
        let mut shutdown_rx = reaper_state.shutdown_tx.subscribe();
        let max_age = Duration::from_secs(30);
        loop {
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(15)) => {
                    let reaped = reaper_state.reap_stale_empty_rooms(max_age).await;
                    if reaped > 0 {
                        debug!(reaped, "reaped stale empty rooms");
                    }
                }
                _ = shutdown_rx.changed() => {
                    if *shutdown_rx.borrow() {
                        break;
                    }
                }
            }
        }
    });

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
    let _ = reaper_handle.await;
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

    use crate::http::{
        federation_rooms_handler, health_handler, leaderboard_handler, metrics_handler,
        queues_handler, recent_receipts_handler,
    };
    use crate::matchmaking::{update_glicko2_match, Glicko2Rating};
    use crate::room::{PeerConn, Room};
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

    #[test]
    fn premature_seed_reveal_and_post_reveal_commit_rejected() {
        let pk1 = "1".repeat(64);
        let pk2 = "2".repeat(64);
        let mut room = Room::new(
            String::from("room-cr"),
            pk1.clone(),
            String::from("hash"),
            String::from("Standard"),
            None,
        );
        let (p1, _rx1) = test_peer(1, false);
        let (p2, _rx2) = test_peer(2, false);
        room.peers.insert(pk1.clone(), p1);
        room.peers.insert(pk2.clone(), p2);

        let expected = room.active_player_pubkeys();
        let n1 = "0102030405060708090a0b0c0d0e0f10";
        let n2 = "102030405060708090a0b0c0d0e0f001";
        let c1 = alt_f_tetra_protocol::compute_commit_hex(n1).unwrap();
        let c2 = alt_f_tetra_protocol::compute_commit_hex(n2).unwrap();

        // Only pk1 commits -> premature reveal must be blocked by !all_committed
        room.commit_reveal.record_commit(pk1.clone(), c1).unwrap();
        assert!(!room.commit_reveal.all_committed(&expected));

        // If reveal phase starts, any subsequent commit must return CommitMismatch
        room.commit_reveal
            .record_reveal(&pk1, n1.to_string())
            .unwrap();
        let err = room.commit_reveal.record_commit(pk2, c2).unwrap_err();
        assert!(matches!(
            err,
            alt_f_tetra_protocol::ProtocolError::CommitMismatch(_)
        ));
    }

    #[test]
    fn team_2v2_single_survivor_awards_both_teammates() {
        let a1 = "a".repeat(64);
        let a2 = "b".repeat(64);
        let b1 = "c".repeat(64);
        let b2 = "d".repeat(64);

        let mut room = Room::new(
            String::from("room-2v2"),
            a1.clone(),
            String::from("hash"),
            String::from("Team 2v2"),
            None,
        );
        room.first_to = 3;
        room.round_active = true;

        let (mut pa1, _r1) = test_peer(1, false);
        pa1.config.team = String::from("A");
        pa1.alive = true;

        let (mut pa2, _r2) = test_peer(2, false);
        pa2.config.team = String::from("A");
        pa2.alive = false;

        let (mut pb1, _r3) = test_peer(3, false);
        pb1.config.team = String::from("B");
        pb1.alive = false;

        let (mut pb2, _r4) = test_peer(4, false);
        pb2.config.team = String::from("B");
        pb2.alive = false;

        room.peers.insert(a1.clone(), pa1);
        room.peers.insert(a2.clone(), pa2);
        room.peers.insert(b1.clone(), pb1);
        room.peers.insert(b2.clone(), pb2);

        room.resolve_elimination(&b2, false, None);

        assert!(!room.round_active);
        assert_eq!(room.scores.get(&a1), Some(&1));
        assert_eq!(room.scores.get(&a2), Some(&1));
        assert_eq!(room.scores.get(&b1).copied().unwrap_or(0), 0);
        assert_eq!(room.scores.get(&b2).copied().unwrap_or(0), 0);
    }

    #[test]
    fn update_player_config_locks_competitive_fields_mid_round() {
        let pk1 = "e".repeat(64);
        let mut room = Room::new(
            String::from("room-lock"),
            pk1.clone(),
            String::from("hash"),
            String::from("Standard"),
            None,
        );
        let (mut p1, _r1) = test_peer(1, false);
        p1.config.team = String::from("A");
        p1.config.handicap_attack_pct = 100;
        p1.config.handicap_garbage_delay_ticks = 30;
        p1.config.start_garbage_lines = 2;
        p1.config.spectator = false;
        room.peers.insert(pk1.clone(), p1);
        room.round_active = true;

        let mut malicious = PlayerConfig::default();
        malicious.callsign = String::from("NewName");
        malicious.team = String::from("B");
        malicious.handicap_attack_pct = 200;
        malicious.handicap_garbage_delay_ticks = 180;
        malicious.start_garbage_lines = 0;
        malicious.spectator = true;
        malicious.target_mode = String::from("payback");

        let updated = room
            .apply_player_config_update(&pk1, 1, malicious)
            .expect("config update should succeed");
        assert_eq!(updated.callsign, "NewName");
        assert_eq!(updated.target_mode, "payback");
        assert_eq!(updated.team, "A");
        assert_eq!(updated.handicap_attack_pct, 100);
        assert_eq!(updated.handicap_garbage_delay_ticks, 30);
        assert_eq!(updated.start_garbage_lines, 2);
        assert!(!updated.spectator);
    }

    #[test]
    fn mechanic_flags_reject_ew_chrono_nexus_when_disabled() {
        let pk1 = "f".repeat(64);
        let mut room = Room::new(
            String::from("room-mech"),
            pk1,
            String::from("hash"),
            String::from("Standard Modern"),
            Some(
                r#"{"mechanics":{"info_warfare_enabled":false,"chrono_fork_enabled":false,"nexus_well_enabled":false}}"#
                    .to_string(),
            ),
        );
        assert!(!room.ew_enabled);
        assert!(!room.chrono_enabled);
        assert!(!room.nexus_enabled);

        room.ruleset_json = Some(
            r#"{"mechanics":{"info_warfare_enabled":true,"chrono_fork_enabled":true,"nexus_well_enabled":true}}"#
                .to_string(),
        );
        room.refresh_mechanic_flags();
        assert!(room.ew_enabled);
        assert!(room.chrono_enabled);
        assert!(room.nexus_enabled);

        room.ruleset_json = None;
        room.refresh_mechanic_flags();
        assert!(!room.ew_enabled);
        assert!(!room.chrono_enabled);
        assert!(!room.nexus_enabled);
    }

    #[test]
    fn glicko2_winner_gains_and_loser_loses_with_bounded_rd_sigma() {
        let mut winner = Glicko2Rating::new(String::from("Alpha"), 1500.0, 350.0);
        let mut loser = Glicko2Rating::new(String::from("Beta"), 1500.0, 350.0);

        update_glicko2_match(&mut winner, &mut loser);

        assert!(winner.mu > 1500.0);
        assert!(loser.mu < 1500.0);
        assert_eq!(winner.wins, 1);
        assert_eq!(loser.losses, 1);
        assert!(winner.rd.is_finite() && (30.0..=350.0).contains(&winner.rd));
        assert!(loser.rd.is_finite() && (30.0..=350.0).contains(&loser.rd));
        assert!(winner.sigma.is_finite() && (0.01..=0.25).contains(&winner.sigma));
        assert!(loser.sigma.is_finite() && (0.01..=0.25).contains(&loser.sigma));
    }

    #[tokio::test]
    async fn queues_leaderboard_and_recent_receipts_endpoints_return_200_json() {
        let state = Arc::new(AppState::new(ServerConfig::default()));

        let q_resp = queues_handler(State(state.clone())).await.into_response();
        assert_eq!(q_resp.status(), axum::http::StatusCode::OK);

        let lb_resp = leaderboard_handler(State(state.clone()))
            .await
            .into_response();
        assert_eq!(lb_resp.status(), axum::http::StatusCode::OK);

        let rcpt_resp = recent_receipts_handler(State(state)).await.into_response();
        assert_eq!(rcpt_resp.status(), axum::http::StatusCode::OK);
    }

    #[test]
    fn shadow_input_batch_and_relay_command_protocol_roundtrip() {
        use alt_f_tetra_protocol::{ClientMessage, ServerMessage};

        let batch = ClientMessage::ShadowInputBatch {
            room_id: String::from("RANKED-1234"),
            entries: vec![(1, 0b101, 0), (2, 0b110, 2)],
        };
        let batch_json = serde_json::to_string(&batch).unwrap();
        let batch_back: ClientMessage = serde_json::from_str(&batch_json).unwrap();
        match batch_back {
            ClientMessage::ShadowInputBatch { room_id, entries } => {
                assert_eq!(room_id, "RANKED-1234");
                assert_eq!(entries, vec![(1, 0b101, 0), (2, 0b110, 2)]);
            }
            _ => panic!("expected ShadowInputBatch"),
        }

        let cmd = ClientMessage::RelayCommand {
            room_id: String::from("RANKED-1234"),
            tick: 42,
            command_json: String::from(r#"{"kind":"chrono_fork"}"#),
        };
        let cmd_json = serde_json::to_string(&cmd).unwrap();
        let cmd_back: ClientMessage = serde_json::from_str(&cmd_json).unwrap();
        match cmd_back {
            ClientMessage::RelayCommand {
                room_id,
                tick,
                command_json,
            } => {
                assert_eq!(room_id, "RANKED-1234");
                assert_eq!(tick, 42);
                assert_eq!(command_json, r#"{"kind":"chrono_fork"}"#);
            }
            _ => panic!("expected RelayCommand"),
        }

        let srv_cmd = ServerMessage::RelayCommand {
            room_id: String::from("RANKED-1234"),
            from_pubkey: "a".repeat(64),
            tick: 42,
            command_json: String::from(r#"{"kind":"chrono_fork"}"#),
        };
        let srv_json = serde_json::to_string(&srv_cmd).unwrap();
        let srv_back: ServerMessage = serde_json::from_str(&srv_json).unwrap();
        assert!(matches!(srv_back, ServerMessage::RelayCommand { tick: 42, .. }));
    }
}
