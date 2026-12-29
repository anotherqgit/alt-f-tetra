use alloc::collections::VecDeque;
use alloc::vec;
use alloc::vec::Vec;
use sha2::{Digest, Sha256};

use crate::rng::DeterministicRng;
use crate::ruleset::{PieceDef, RandomizerConfig};

/// Deterministic piece generator supporting all 20 configured randomizer modes.
#[derive(Debug, Clone)]
pub struct PieceRandomizer {
    config: RandomizerConfig,
    piece_count: usize,
    bag: Vec<usize>,
    history: VecDeque<usize>,
    total_weight: u64,
    bag_index: u32,
    i_idx: Option<usize>,
    t_idx: Option<usize>,
    szo_indices: Vec<usize>,
    last_piece: Option<usize>,
    repeat_left: u8,
    chaos_age: Vec<u32>,
}

impl PieceRandomizer {
    pub fn new(config: RandomizerConfig, pieces: &[PieceDef]) -> Self {
        let piece_count = pieces.len();
        let mut history = VecDeque::new();
        let mut total_weight = 0u64;
        let i_idx = pieces.iter().position(|p| p.name == "I");
        let t_idx = pieces.iter().position(|p| p.name == "T");
        let szo_indices: Vec<usize> = pieces
            .iter()
            .enumerate()
            .filter(|(_, p)| matches!(p.name.as_str(), "S" | "Z" | "O"))
            .map(|(i, _)| i)
            .collect();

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
            RandomizerConfig::TgmStrict => {
                // Classic TGM starts with Z,Z,S,S in history to avoid S/Z/O opener
                for &idx in &szo_indices {
                    if history.len() < 4 {
                        history.push_back(idx);
                    }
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
            bag_index: 0,
            i_idx,
            t_idx,
            szo_indices,
            last_piece: None,
            repeat_left: 0,
            chaos_age: vec![1; piece_count],
        }
    }

    fn refill_standard_bag(&mut self, copies: usize, extra_random: usize, rng: &mut DeterministicRng) {
        self.bag.clear();
        for _ in 0..copies.max(1) {
            for i in 0..self.piece_count {
                self.bag.push(i);
            }
        }
        for _ in 0..extra_random {
            self.bag.push(rng.gen_range(self.piece_count as u32) as usize);
        }
        rng.shuffle(&mut self.bag);
        self.bag_index = self.bag_index.saturating_add(1);
    }

    /// Draws the next piece index using the dedicated piece PRNG stream.
    pub fn next_piece(&mut self, rng: &mut DeterministicRng) -> usize {
        if self.piece_count == 0 {
            return 0;
        }
        let pc = self.piece_count;
        match &self.config {
            RandomizerConfig::SevenBag => {
                if self.bag.is_empty() {
                    self.refill_standard_bag(1, 0, rng);
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::NBag { n } => {
                let copies = (*n).max(1) as usize;
                if self.bag.is_empty() {
                    self.refill_standard_bag(copies, 0, rng);
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::Bag14 => {
                if self.bag.is_empty() {
                    self.refill_standard_bag(2, 0, rng);
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::Bag7Plus1 => {
                if self.bag.is_empty() {
                    self.refill_standard_bag(1, 1, rng);
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::Bag7Plus2 => {
                if self.bag.is_empty() {
                    self.refill_standard_bag(1, 2, rng);
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::Bag7PlusX => {
                if self.bag.is_empty() {
                    let extra = 3usize.saturating_sub(self.bag_index as usize);
                    self.refill_standard_bag(1, extra, rng);
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::Pairs | RandomizerConfig::Triples => {
                let run_len = if matches!(self.config, RandomizerConfig::Pairs) { 2 } else { 3 };
                if self.repeat_left > 0 {
                    if let Some(lp) = self.last_piece {
                        self.repeat_left -= 1;
                        return lp;
                    }
                }
                if self.bag.is_empty() {
                    self.refill_standard_bag(1, 0, rng);
                }
                let p = self.bag.pop().unwrap_or(0);
                self.last_piece = Some(p);
                self.repeat_left = run_len - 1;
                p
            }
            RandomizerConfig::NoRepeat => {
                let mut chosen = rng.gen_range(pc as u32) as usize;
                if pc > 1 && self.last_piece == Some(chosen) {
                    chosen = (chosen + 1 + rng.gen_range((pc - 1) as u32) as usize) % pc;
                }
                self.last_piece = Some(chosen);
                chosen
            }
            RandomizerConfig::NoSzoStart => {
                if self.bag.is_empty() {
                    let first_bag = self.bag_index == 0;
                    self.refill_standard_bag(1, 0, rng);
                    if first_bag && !self.szo_indices.is_empty() {
                        // Top of Vec (popped first) must not be S, Z, or O
                        if let Some(&top) = self.bag.last() {
                            if self.szo_indices.contains(&top) {
                                if let Some(pos) = self.bag.iter().position(|x| !self.szo_indices.contains(x)) {
                                    let last_idx = self.bag.len() - 1;
                                    self.bag.swap(pos, last_idx);
                                }
                            }
                        }
                    }
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::DroughtI => {
                if self.bag.is_empty() {
                    self.bag.clear();
                    let skip_i = self.bag_index % 2 == 1;
                    for i in 0..pc {
                        if skip_i && Some(i) == self.i_idx {
                            continue;
                        }
                        self.bag.push(i);
                    }
                    if self.bag.is_empty() {
                        self.bag.push(0);
                    }
                    rng.shuffle(&mut self.bag);
                    self.bag_index = self.bag_index.saturating_add(1);
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::FloodT => {
                if self.bag.is_empty() {
                    self.refill_standard_bag(1, 0, rng);
                    if let Some(ti) = self.t_idx {
                        self.bag.push(ti);
                        rng.shuffle(&mut self.bag);
                    }
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::FloodI => {
                if self.bag.is_empty() {
                    self.refill_standard_bag(1, 0, rng);
                    if let Some(ii) = self.i_idx {
                        self.bag.push(ii);
                        rng.shuffle(&mut self.bag);
                    }
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::MirrorBag => {
                if self.bag.is_empty() {
                    let mut one: Vec<usize> = (0..pc).collect();
                    rng.shuffle(&mut one);
                    let mut rev = one.clone();
                    rev.reverse();
                    self.bag.clear();
                    self.bag.extend(rev);
                    self.bag.extend(one);
                    self.bag_index = self.bag_index.saturating_add(1);
                }
                self.bag.pop().unwrap_or(0)
            }
            RandomizerConfig::TgmStrict => {
                let first_piece = self.last_piece.is_none();
                let mut chosen = rng.gen_range(pc as u32) as usize;
                for _ in 0..4 {
                    let bad_first = first_piece && self.szo_indices.contains(&chosen);
                    if !bad_first && !self.history.contains(&chosen) {
                        break;
                    }
                    chosen = rng.gen_range(pc as u32) as usize;
                }
                if self.history.len() >= 4 {
                    self.history.pop_front();
                }
                self.history.push_back(chosen);
                self.last_piece = Some(chosen);
                chosen
            }
            RandomizerConfig::NesClassic => {
                let mut chosen = rng.gen_range(pc as u32) as usize;
                if self.last_piece == Some(chosen) {
                    chosen = rng.gen_range(pc as u32) as usize;
                }
                self.last_piece = Some(chosen);
                chosen
            }
            RandomizerConfig::ChaosWeights => {
                let total: u64 = self.chaos_age.iter().map(|&a| a as u64).sum::<u64>().max(1);
                let mut roll = rng.gen_range(total.min(u32::MAX as u64) as u32) as u64;
                let mut chosen = pc - 1;
                for (i, &w) in self.chaos_age.iter().enumerate() {
                    if roll < w as u64 {
                        chosen = i;
                        break;
                    }
                    roll -= w as u64;
                }
                for (i, age) in self.chaos_age.iter_mut().enumerate() {
                    if i == chosen {
                        *age = 1;
                    } else {
                        *age = age.saturating_add(2).min(64);
                    }
                }
                chosen
            }
            RandomizerConfig::Memoryless => rng.gen_range(pc as u32) as usize,
            RandomizerConfig::HistoryReroll {
                history_len,
                rerolls,
                ..
            } => {
                let mut chosen = rng.gen_range(pc as u32) as usize;
                for _ in 0..*rerolls {
                    if !self.history.contains(&chosen) {
                        break;
                    }
                    chosen = rng.gen_range(pc as u32) as usize;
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
                let bound = self.total_weight.min(u32::MAX as u64) as u32;
                let mut roll = rng.gen_range(bound) as u64;
                for (idx, &w) in weights.iter().enumerate() {
                    let wu = w as u64;
                    if roll < wu {
                        return idx;
                    }
                    roll -= wu;
                }
                pc - 1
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
        hasher.update((self.bag_index as u64).to_le_bytes());
        hasher.update((self.last_piece.map(|p| p as u32 + 1).unwrap_or(0)).to_le_bytes());
        hasher.update(self.repeat_left.to_le_bytes());
        for &a in &self.chaos_age {
            hasher.update(a.to_le_bytes());
        }
    }
}
