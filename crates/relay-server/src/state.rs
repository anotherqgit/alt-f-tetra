use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicU64, AtomicUsize};
use std::sync::Arc;
use std::time::Instant;

use alt_f_tetra_protocol::{PlayerConfig, RoomSummary};
use tokio::sync::{watch, RwLock};

use crate::config::ServerConfig;
use crate::room::{Room, Tx};

pub struct MatchmakingTicket {
    pub conn_id: u64,
    pub pubkey: String,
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
    /// Per-room locking: outer map is only write-locked on room creation/deletion.
    pub rooms: RwLock<HashMap<String, Arc<RwLock<Room>>>>,
    pub federated_rooms: RwLock<HashMap<String, FederatedPeerEntry>>,
    pub matchmaking_queue: RwLock<VecDeque<MatchmakingTicket>>,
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
            rooms: RwLock::new(HashMap::new()),
            federated_rooms: RwLock::new(HashMap::new()),
            matchmaking_queue: RwLock::new(VecDeque::new()),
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
}
