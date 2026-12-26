use rand_chacha::ChaCha8Rng;
use rand_core::{RngCore, SeedableRng};
use sha2::{Digest, Sha256};

/// Domain tags ensuring piece generation and garbage hole generation
/// operate on completely independent PRNG streams.
pub const DOMAIN_PIECE_STREAM: &[u8] = b"alt-f-tetra:v1:piece-rng";
pub const DOMAIN_GARBAGE_STREAM: &[u8] = b"alt-f-tetra:v1:garbage-rng";

/// Deterministic PRNG stream backed by ChaCha8.
#[derive(Debug, Clone)]
pub struct DeterministicRng {
    seed: [u8; 32],
    inner: ChaCha8Rng,
    calls: u64,
}

impl DeterministicRng {
    /// Derives an independent 32-byte sub-seed from `(master_seed, domain)` using SHA-256.
    pub fn from_seed_and_domain(master_seed: &[u8; 32], domain: &[u8]) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(domain);
        hasher.update([0u8]);
        hasher.update(master_seed);
        let derived: [u8; 32] = hasher.finalize().into();
        let inner = ChaCha8Rng::from_seed(derived);
        Self {
            seed: derived,
            inner,
            calls: 0,
        }
    }

    /// Next uniform `u32`.
    #[inline]
    pub fn next_u32(&mut self) -> u32 {
        self.calls = self.calls.wrapping_add(1);
        self.inner.next_u32()
    }

    /// Unbiased uniform integer in `[0, bound)` using rejection sampling (Lemire-free, pure u32/u64).
    /// Returns 0 if `bound <= 1`.
    pub fn gen_range(&mut self, bound: u32) -> u32 {
        if bound <= 1 {
            return 0;
        }
        let zone = u32::MAX - (u32::MAX % bound);
        loop {
            let v = self.next_u32();
            if v < zone {
                return v % bound;
            }
        }
    }

    /// Deterministic Fisher-Yates shuffle.
    pub fn shuffle<T>(&mut self, slice: &mut [T]) {
        let len = slice.len();
        if len <= 1 {
            return;
        }
        for i in (1..len).rev() {
            let j = self.gen_range((i + 1) as u32) as usize;
            slice.swap(i, j);
        }
    }

    /// Writes canonical RNG state into a SHA-256 hasher for deterministic `state_hash()`.
    pub fn hash_into(&self, hasher: &mut Sha256) {
        hasher.update(self.seed);
        hasher.update(self.inner.get_word_pos().to_le_bytes());
        hasher.update(self.calls.to_le_bytes());
    }
}
