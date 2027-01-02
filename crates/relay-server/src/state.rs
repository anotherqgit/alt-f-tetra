use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use alt_f_tetra_protocol::{PlayerConfig, PlayerIdentity, RoomSummary};
use tokio::sync::{watch, RwLock};

use crate::audit::ServerMatchReceipt;
use crate::config::ServerConfig;
use crate::matchmaking::{Glicko2Rating, MatchmakingRulesConfig};
use crate::room::{Room, Tx};

pub struct MatchmakingTicket {
    pub conn_id: u64,
    pub pubkey: String,
    pub queue_id: String,
    pub rating_mu: f64,
    pub queued_at: Instant,
    pub control_tx: Tx,
    pub _config: PlayerConfig,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct FrontierBountyRecord {
    pub seed_code: String,
    pub world_name: String,
    pub discoverer: String,
    pub epoch: u32,
    pub law_summary: String,
    pub attempts: u32,
    pub clears: u32,
    pub upvotes: u32,
    pub best_ticks: u64,
    pub zk_receipt_hash: String,
}

pub struct FederatedPeerEntry {
    pub rooms: Vec<RoomSummary>,
    pub updated_at: Instant,
}

pub struct AppState {
    pub config: ServerConfig,
    pub server_identity: PlayerIdentity,
    pub matchmaking_rules: MatchmakingRulesConfig,
    /// Per-room locking: outer map is only write-locked on room creation/deletion.
    pub rooms: RwLock<HashMap<String, Arc<RwLock<Room>>>>,
    pub federated_rooms: RwLock<HashMap<String, FederatedPeerEntry>>,
    pub matchmaking_queue: RwLock<VecDeque<MatchmakingTicket>>,
    pub leaderboard: RwLock<HashMap<String, Glicko2Rating>>,
    pub recent_receipts: RwLock<VecDeque<ServerMatchReceipt>>,
    pub frontier_bounties: RwLock<HashMap<String, FrontierBountyRecord>>,
    /// Deduplicates upvotes per `(seed_code -> set of voter IPs)`.
    pub frontier_upvoters: RwLock<HashMap<String, HashSet<String>>>,
    pub active_rooms: AtomicUsize,
    pub active_ws: AtomicUsize,
    pub active_bounties: AtomicUsize,
    pub active_mm_queue: AtomicUsize,
    pub relayed_frames: AtomicU64,
    pub next_conn_id: AtomicU64,
    pub shutdown_tx: watch::Sender<bool>,
}

impl AppState {
    pub fn new(config: ServerConfig) -> Self {
        let (shutdown_tx, _) = watch::channel(false);
        Self {
            config,
            server_identity: PlayerIdentity::generate(),
            matchmaking_rules: MatchmakingRulesConfig::load_builtin(),
            rooms: RwLock::new(HashMap::new()),
            federated_rooms: RwLock::new(HashMap::new()),
            matchmaking_queue: RwLock::new(VecDeque::new()),
            leaderboard: RwLock::new(HashMap::new()),
            recent_receipts: RwLock::new(VecDeque::new()),
            frontier_bounties: RwLock::new(HashMap::new()),
            frontier_upvoters: RwLock::new(HashMap::new()),
            active_rooms: AtomicUsize::new(0),
            active_ws: AtomicUsize::new(0),
            active_bounties: AtomicUsize::new(0),
            active_mm_queue: AtomicUsize::new(0),
            relayed_frames: AtomicU64::new(0),
            next_conn_id: AtomicU64::new(1),
            shutdown_tx,
        }
    }

    /// Acquires a brief read lock on the room table and clones the `Arc` for a single room.
    pub async fn get_room(&self, room_id: &str) -> Option<Arc<RwLock<Room>>> {
        let guard = self.rooms.read().await;
        guard.get(room_id).cloned()
    }

    /// Reaps empty rooms that have existed for at least `max_age`.
    pub async fn reap_stale_empty_rooms(&self, max_age: Duration) -> usize {
        let mut rooms = self.rooms.write().await;
        let mut to_remove = Vec::new();
        for (rid, room_arc) in rooms.iter() {
            if let Ok(room) = room_arc.try_read() {
                if room.peers.is_empty() && room.created_at.elapsed() >= max_age {
                    to_remove.push(rid.clone());
                }
            }
        }
        for rid in &to_remove {
            rooms.remove(rid);
        }
        if !to_remove.is_empty() {
            self.active_rooms.store(rooms.len(), Ordering::Relaxed);
        }
        to_remove.len()
    }
}
