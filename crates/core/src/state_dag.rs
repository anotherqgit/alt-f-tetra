use alloc::collections::{BTreeMap, VecDeque};
use alloc::string::String;
use alloc::sync::Arc;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

use crate::engine::{GameState, SimEvent};
use crate::input::InputFrame;

/// Content-addressed identifier for a persistent state node in the multiverse DAG.
pub type StateNodeId = u64;

/// A single immutable snapshot node in the persistent state DAG.
/// Uses `Arc<GameState>` for O(1) structural-sharing clones when branching timelines.
#[derive(Debug, Clone)]
pub struct StateNode {
    pub id: StateNodeId,
    pub parent: Option<StateNodeId>,
    pub tick: u64,
    pub branch_id: u32,
    pub state_hash: String,
    pub input_bits: u16,
    pub injected_garbage: u32,
    pub state: Arc<GameState>,
}

/// Summary metadata exported to UI / Replay Multiverse Tree views.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StateNodeMeta {
    pub id: StateNodeId,
    pub parent: Option<StateNodeId>,
    pub tick: u64,
    pub branch_id: u32,
    pub state_hash: String,
    pub score: u64,
    pub attack_sent: u64,
}

/// Persistent Hash-Consed State DAG + Ring-Buffer Snapshot Manager.
/// Powers:
/// - O(k) deterministic rollback (never re-simulates from tick 0)
/// - Chrono-Fork PvP (branching two parallel futures & collapsing to the winner)
/// - Retroactive Past-Garbage injection (re-simulating a bounded suffix with altered past)
/// - Infinite-branch Replay Multiverse Trees
#[derive(Debug, Clone)]
pub struct StateDag {
    nodes: BTreeMap<StateNodeId, StateNode>,
    /// Ring buffer of recent node IDs across all branches for O(1) bounded memory eviction.
    ring: VecDeque<StateNodeId>,
    max_ring_len: usize,
    /// Warm checkpoint ring retaining every `warm_interval_ticks` snapshot even after hot eviction.
    warm_interval_ticks: u64,
    max_warm_checkpoints: usize,
    warm_checkpoints: VecDeque<StateNode>,
    next_id: StateNodeId,
    next_branch_id: u32,
    pub active_head: StateNodeId,
    /// Optional secondary active branch head during a Chrono-Fork.
    pub fork_head: Option<StateNodeId>,
}

impl StateDag {
    pub fn new(initial: GameState, max_ring_len: usize) -> Self {
        let hash = initial.state_hash_hex();
        let root = StateNode {
            id: 1,
            parent: None,
            tick: initial.tick,
            branch_id: 0,
            state_hash: hash,
            input_bits: 0,
            injected_garbage: 0,
            state: Arc::new(initial),
        };
        let warm_interval_ticks: u64 = 60;
        let max_warm_checkpoints: usize = 30;
        let mut warm_checkpoints = VecDeque::with_capacity(max_warm_checkpoints + 1);
        if root.tick % warm_interval_ticks == 0 {
            warm_checkpoints.push_back(root.clone());
        }
        let mut nodes = BTreeMap::new();
        nodes.insert(1, root);
        let mut ring = VecDeque::with_capacity(max_ring_len.max(64) + 1);
        ring.push_back(1);
        Self {
            nodes,
            ring,
            max_ring_len: max_ring_len.max(64),
            warm_interval_ticks,
            max_warm_checkpoints,
            warm_checkpoints,
            next_id: 2,
            next_branch_id: 1,
            active_head: 1,
            fork_head: None,
        }
    }

    pub fn get(&self, id: StateNodeId) -> Option<&StateNode> {
        self.nodes.get(&id)
    }

    pub fn active_state(&self) -> Option<&GameState> {
        self.nodes.get(&self.active_head).map(|n| n.state.as_ref())
    }

    pub fn warm_checkpoint_count(&self) -> usize {
        self.warm_checkpoints.len()
    }

    fn record_warm_checkpoint(&mut self, node: &StateNode) {
        if self.warm_interval_ticks > 0 && node.tick % self.warm_interval_ticks == 0 {
            self.warm_checkpoints.push_back(node.clone());
            while self.warm_checkpoints.len() > self.max_warm_checkpoints {
                self.warm_checkpoints.pop_front();
            }
        }
    }

    fn evict_excess(&mut self) {
        while self.ring.len() > self.max_ring_len {
            let Some(evicted) = self.ring.pop_front() else {
                break;
            };
            // Preserve root (id=1) and any active/fork heads
            if evicted != 1 && evicted != self.active_head && Some(evicted) != self.fork_head {
                self.nodes.remove(&evicted);
            }
        }
    }

    /// Commits a new immutable snapshot child under `parent_id`.
    pub fn commit(
        &mut self,
        parent_id: StateNodeId,
        branch_id: u32,
        input_bits: u16,
        injected_garbage: u32,
        state: GameState,
    ) -> StateNodeId {
        let id = self.next_id;
        self.next_id += 1;
        let tick = state.tick;
        let state_hash = state.state_hash_hex();
        let node = StateNode {
            id,
            parent: Some(parent_id),
            tick,
            branch_id,
            state_hash,
            input_bits,
            injected_garbage,
            state: Arc::new(state),
        };
        self.record_warm_checkpoint(&node);
        self.nodes.insert(id, node);
        self.ring.push_back(id);
        self.evict_excess();
        id
    }

    /// Steps the active head forward by one deterministic tick and commits the new node.
    pub fn step_active(&mut self, input_bits: u16, garbage_lines: u32) -> (StateNodeId, Vec<SimEvent>) {
        let parent_id = self.active_head;
        let (branch_id, mut next_state) = match self.nodes.get(&parent_id) {
            Some(n) => (n.branch_id, (*n.state).clone()),
            None => return (parent_id, Vec::new()),
        };
        if garbage_lines > 0 {
            next_state.queue_garbage(garbage_lines);
        }
        let events = next_state.step(InputFrame::new(input_bits));
        let new_id = self.commit(parent_id, branch_id, input_bits, garbage_lines, next_state);
        self.active_head = new_id;
        (new_id, events)
    }

    /// Creates a new Chrono-Fork timeline branch starting from `active_head` in O(1) via `Arc::clone`.
    pub fn fork_from_active(&mut self) -> Option<StateNodeId> {
        let cur = self.nodes.get(&self.active_head)?.clone();
        let branch_id = self.next_branch_id;
        self.next_branch_id += 1;
        let id = self.next_id;
        self.next_id += 1;
        let forked = StateNode {
            id,
            parent: Some(cur.id),
            tick: cur.tick,
            branch_id,
            state_hash: cur.state_hash,
            input_bits: 0,
            injected_garbage: 0,
            state: Arc::clone(&cur.state),
        };
        self.nodes.insert(id, forked);
        self.fork_head = Some(id);
        self.ring.push_back(id);
        self.evict_excess();
        Some(id)
    }

    /// Steps the secondary fork branch if a Chrono-Fork is active.
    pub fn step_fork(&mut self, input_bits: u16, garbage_lines: u32) -> Option<(StateNodeId, Vec<SimEvent>)> {
        let parent_id = self.fork_head?;
        let (branch_id, mut next_state) = {
            let n = self.nodes.get(&parent_id)?;
            (n.branch_id, (*n.state).clone())
        };
        if garbage_lines > 0 {
            next_state.queue_garbage(garbage_lines);
        }
        let events = next_state.step(InputFrame::new(input_bits));
        let new_id = self.commit(parent_id, branch_id, input_bits, garbage_lines, next_state);
        self.fork_head = Some(new_id);
        Some((new_id, events))
    }

    /// Collapses a Chrono-Fork by choosing either the primary (`keep_fork == false`)
    /// or the forked branch (`keep_fork == true`) as the new canonical `active_head`.
    pub fn collapse_fork(&mut self, keep_fork: bool) -> StateNodeId {
        if keep_fork {
            if let Some(fid) = self.fork_head.take() {
                self.active_head = fid;
            }
        } else {
            self.fork_head = None;
        }
        self.active_head
    }

    /// Finds the nearest retained ancestor node at or before `target_tick` along `active_head`'s lineage.
    /// If older ancestors were evicted, clamps cleanly to the oldest retained ancestor.
    pub fn find_ancestor_at_or_before(&self, target_tick: u64) -> Option<StateNodeId> {
        let mut cur = Some(self.active_head);
        let mut oldest_retained = None;
        while let Some(id) = cur {
            let Some(node) = self.nodes.get(&id) else {
                break;
            };
            oldest_retained = Some(id);
            if node.tick <= target_tick {
                return Some(id);
            }
            cur = node.parent;
        }
        oldest_retained
    }

    /// Retroactively injects `garbage_lines` at `ticks_ago` in the past and deterministically
    /// re-simulates the exact recorded input sequence forward to the present tick!
    /// Clamps cleanly to the oldest retained ancestor if older nodes were pruned.
    pub fn retroactive_inject_garbage(
        &mut self,
        ticks_ago: u64,
        garbage_lines: u32,
    ) -> Option<(StateNodeId, u64)> {
        if garbage_lines == 0 {
            return Some((self.active_head, 0));
        }
        let head_tick = self.nodes.get(&self.active_head)?.tick;
        let target_tick = head_tick.saturating_sub(ticks_ago);

        // Collect suffix (input_bits, existing_garbage) from anchor+1 ..= active_head
        let mut suffix: Vec<(u16, u32)> = Vec::new();
        let mut cur = Some(self.active_head);
        let mut anchor_id = self.active_head;

        while let Some(id) = cur {
            let Some(node) = self.nodes.get(&id) else {
                break;
            };
            anchor_id = id;
            if node.tick <= target_tick || node.parent.is_none() {
                break;
            }
            let Some(parent_id) = node.parent else {
                break;
            };
            if !self.nodes.contains_key(&parent_id) {
                break;
            }
            suffix.push((node.input_bits, node.injected_garbage));
            cur = Some(parent_id);
        }
        suffix.reverse();

        let anchor = self.nodes.get(&anchor_id)?;
        let mut sim_state = (*anchor.state).clone();
        // Inject retroactive garbage at the historical anchor tick!
        sim_state.queue_garbage(garbage_lines);

        let branch_id = self.next_branch_id;
        self.next_branch_id += 1;
        let mut parent_id = anchor_id;
        let mut count = 0u64;

        for (bits, orig_garb) in suffix {
            if orig_garb > 0 {
                sim_state.queue_garbage(orig_garb);
            }
            let _ = sim_state.step(InputFrame::new(bits));
            parent_id = self.commit(parent_id, branch_id, bits, orig_garb, sim_state.clone());
            count += 1;
        }

        if count == 0 {
            parent_id = self.commit(anchor_id, branch_id, 0, garbage_lines, sim_state);
        }

        self.active_head = parent_id;
        Some((parent_id, count))
    }

    /// Finds the best retained checkpoint at or before `tick` across both hot `nodes` and `warm_checkpoints`.
    pub fn find_best_checkpoint_at_or_before(&self, tick: u64) -> Option<&StateNode> {
        self.nodes
            .values()
            .chain(self.warm_checkpoints.iter())
            .filter(|n| n.tick <= tick)
            .max_by_key(|n| (n.tick, n.id))
    }

    /// Exports lightweight metadata for all retained nodes in the DAG.
    pub fn list_meta(&self) -> Vec<StateNodeMeta> {
        self.nodes
            .values()
            .map(|n| StateNodeMeta {
                id: n.id,
                parent: n.parent,
                tick: n.tick,
                branch_id: n.branch_id,
                state_hash: n.state_hash.clone(),
                score: n.state.stats.score,
                attack_sent: n.state.stats.attack_sent,
            })
            .collect()
    }
}
