use std::sync::Arc;
use std::time::{Duration, Instant};

use alt_f_tetra_protocol::{FederationRoomsResponse, RoomSummary};
use tracing::{debug, info, warn};

use crate::state::{AppState, FederatedPeerEntry};

pub async fn run_federation_gossip(state: Arc<AppState>) {
    if state.config.peer_urls.is_empty() {
        return;
    }
    info!(
        peers = state.config.peer_urls.len(),
        "starting federation gossip loop"
    );
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap_or_default();

    let mut shutdown_rx = state.shutdown_tx.subscribe();
    let max_bytes = state.config.federation_max_response_bytes;
    let ttl = Duration::from_secs(state.config.federation_peer_ttl_secs);

    loop {
        if *shutdown_rx.borrow() {
            info!("federation gossip loop shutting down");
            break;
        }

        for peer in &state.config.peer_urls {
            if *shutdown_rx.borrow() {
                break;
            }
            let url = format!("{}/federation/rooms", peer.trim_end_matches('/'));
            match client.get(&url).send().await {
                Ok(resp) => {
                    if let Some(len) = resp.content_length() {
                        if len as usize > max_bytes {
                            warn!(%peer, len, max_bytes, "federation response exceeds size limit");
                            continue;
                        }
                    }
                    match resp.bytes().await {
                        Ok(bytes) => {
                            if bytes.len() > max_bytes {
                                warn!(%peer, len = bytes.len(), max_bytes, "federation response body exceeds size limit");
                                continue;
                            }
                            match serde_json::from_slice::<FederationRoomsResponse>(&bytes) {
                                Ok(body) => {
                                    let direct: Vec<RoomSummary> = body
                                        .rooms
                                        .into_iter()
                                        .filter(|r| {
                                            r.host_server == body.server_id
                                                && r.host_server != state.config.server_id
                                        })
                                        .take(256)
                                        .collect();
                                    debug!(
                                        %peer,
                                        remote_server = %body.server_id,
                                        rooms = direct.len(),
                                        "federation gossip synced"
                                    );
                                    let mut fed = state.federated_rooms.write().await;
                                    fed.insert(
                                        peer.clone(),
                                        FederatedPeerEntry {
                                            rooms: direct,
                                            updated_at: Instant::now(),
                                        },
                                    );
                                }
                                Err(e) => {
                                    warn!(%peer, error = %e, "federation gossip failed to decode response");
                                }
                            }
                        }
                        Err(e) => {
                            warn!(%peer, error = %e, "federation gossip failed reading body");
                        }
                    }
                }
                Err(e) => {
                    warn!(%peer, error = %e, "federation gossip request failed");
                }
            }
        }

        // Expire stale peer entries that have not refreshed within TTL
        {
            let mut fed = state.federated_rooms.write().await;
            fed.retain(|peer, entry| {
                let fresh = entry.updated_at.elapsed() <= ttl;
                if !fresh {
                    debug!(%peer, "expired stale federated peer rooms");
                }
                fresh
            });
        }

        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(15)) => {}
            _ = shutdown_rx.changed() => {
                if *shutdown_rx.borrow() {
                    info!("federation gossip loop shutting down");
                    break;
                }
            }
        }
    }
}
