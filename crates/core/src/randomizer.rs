use alloc::collections::VecDeque;
use alloc::vec::Vec;
use sha2::{Digest, Sha256};

use crate::rng::DeterministicRng;
use crate::ruleset::{PieceDef, RandomizerConfig};

/// Deterministic piece generator supporting all configured randomizer modes.
#[derive(Debug, Clone)]
pub struct PieceRandomizer {
    config: RandomizerConfig,
    piece_count: usize,
    bag: Vec<usize>,
    history: VecDeque<usize>,
    total_weight: u64,
}

impl PieceRandomizer {
    pub fn new(config: RandomizerConfig, pieces: &[PieceDef]) -> Self {
        let piece_count = pieces.len();
        let mut history = VecDeque::new();
        let mut total_weight = 0u64;

        match &config {
            RandomizerConfig::HistoryReroll {
                history_len,
                initial_history,
                ..
            } => {
                for name in initial_history {
                    if let Some(idx) = pieces.iter().position(|p| &p.name == name) {
                        history.push_back(idx);
                    }
                }
                while history.len() > *history_len {
                    history.pop_front();
                }
            }
            RandomizerConfig::Weighted { weights } => {
                total_weight = weights.iter().map(|&w| w as u64).sum();
            }
            _ => {}
        }

        Self {
            config,
            piece_count,
            bag: Vec::new(),
            history,
            total_weight,
        }
    }

    /// Draws the next piece index using the dedicated piece PRNG stream.
    pub fn next_piece(&mut self, rng: &mut DeterministicRng) -> usize {
        if self.piece_count == 0 {
            return 0;
        }
        match &self.config {
            RandomizerConfig::SevenBag => {
                if self.bag.is_empty() {
                    self.bag.clear();
                    for i in 0..self.piece_count {
                        self.bag.push(i);
                    }
                    rng.shuffle(&mut self.bag);
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::NBag { n } => {
                if self.bag.is_empty() {
                    self.bag.clear();
                    let copies = (*n).max(1) as usize;
                    for _ in 0..copies {
                        for i in 0..self.piece_count {
                            self.bag.push(i);
                        }
                    }
                    rng.shuffle(&mut self.bag);
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::Memoryless => rng.gen_range(self.piece_count as u32) as usize,
            RandomizerConfig::HistoryReroll {
                history_len,
                rerolls,
                ..
            } => {
                let mut chosen = rng.gen_range(self.piece_count as u32) as usize;
                for _ in 0..*rerolls {
                    if !self.history.contains(&chosen) {
                        break;
                    }
                    chosen = rng.gen_range(self.piece_count as u32) as usize;
                }
                if *history_len > 0 {
                    if self.history.len() >= *history_len {
                        self.history.pop_front();
                    }
                    self.history.push_back(chosen);
                }
                chosen
            }
            RandomizerConfig::Weighted { weights } => {
                if self.total_weight == 0 {
                    return 0;
                }
                // Use u32 gen_range if total_weight fits in u32 (always true for reasonable weights).
                let bound = self.total_weight.min(u32::MAX as u64) as u32;
                let mut roll = rng.gen_range(bound) as u64;
                for (idx, &w) in weights.iter().enumerate() {
                    let wu = w as u64;
                    if roll < wu {
                        return idx;
                    }
                    roll -= wu;
                }
                self.piece_count - 1
            }
        }
    }

    pub fn hash_into(&self, hasher: &mut Sha256) {
        hasher.update((self.bag.len() as u32).to_le_bytes());
        for &p in &self.bag {
            hasher.update((p as u32).to_le_bytes());
        }
        hasher.update((self.history.len() as u32).to_le_bytes());
        for &p in &self.history {
            hasher.update((p as u32).to_le_bytes());
        }
    }
}
