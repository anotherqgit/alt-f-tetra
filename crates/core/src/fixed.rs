use serde::{Deserialize, Serialize};

/// Q16.16 unsigned fixed-point number (1.0 == 65536).
/// Used for gravity curves and soft-drop accumulation with zero floating-point math.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Fixed16(pub u32);

impl Fixed16 {
    pub const ZERO: Self = Self(0);
    pub const ONE: Self = Self(1 << 16);
    pub const FRAC_BITS: u32 = 16;
    pub const SCALE: u32 = 1 << 16;

    #[inline]
    pub const fn from_raw(raw: u32) -> Self {
        Self(raw)
    }

    #[inline]
    pub const fn raw(self) -> u32 {
        self.0
    }

    #[inline]
    pub const fn from_int(n: u32) -> Self {
        Self(n.saturating_mul(Self::SCALE))
    }

    /// Exact integer ratio `num / den` in Q16.16 (truncated toward zero).
    /// Returns `Fixed16::ZERO` if `den == 0`.
    #[inline]
    pub const fn from_ratio(num: u32, den: u32) -> Self {
        if den == 0 {
            return Self::ZERO;
        }
        let scaled = ((num as u64) << Self::FRAC_BITS) / (den as u64);
        if scaled > u32::MAX as u64 {
            Self(u32::MAX)
        } else {
            Self(scaled as u32)
        }
    }

    #[inline]
    pub const fn floor_int(self) -> u32 {
        self.0 >> Self::FRAC_BITS
    }

    #[inline]
    pub const fn frac_raw(self) -> u32 {
        self.0 & (Self::SCALE - 1)
    }

    #[inline]
    pub const fn saturating_add(self, rhs: Self) -> Self {
        Self(self.0.saturating_add(rhs.0))
    }

    #[inline]
    pub const fn saturating_sub(self, rhs: Self) -> Self {
        Self(self.0.saturating_sub(rhs.0))
    }

    #[inline]
    pub const fn saturating_mul_int(self, factor: u32) -> Self {
        let prod = (self.0 as u64).saturating_mul(factor as u64);
        if prod > u32::MAX as u64 {
            Self(u32::MAX)
        } else {
            Self(prod as u32)
        }
    }

    /// Consumes whole integer rows from this accumulator, returning `(whole_rows, remaining_frac)`.
    #[inline]
    pub const fn take_whole(self) -> (u32, Self) {
        (self.floor_int(), Self(self.frac_raw()))
    }
}
