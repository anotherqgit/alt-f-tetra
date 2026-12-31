use crate::engine::GameState;

/// Pure deterministic `u128` integer logarithmic infinite B2B bonus:
/// `base_bonus + floor(ln(1 + 0.8 * b2b_count))` (no floats, no upper cap).
pub(crate) fn logarithmic_b2b_bonus(base_bonus: u32, b2b_count: u32) -> u32 {
    let target = 1_000_000_000u128
        .saturating_add(800_000_000u128.saturating_mul(b2b_count as u128));
    let mut pow = 1_000_000_000u128;
    let mut log_extra = 0u32;
    while let Some(prod) = pow.checked_mul(2_718_281_828u128) {
        let next = prod / 1_000_000_000u128;
        if next <= target {
            pow = next;
            log_extra = log_extra.saturating_add(1);
        } else {
            break;
        }
    }
    base_bonus.saturating_add(log_extra)
}

impl GameState {
    pub(crate) fn cancel_pending_garbage(&mut self, mut attack: u32) -> (u32, u32) {
        let mut canceled = 0u32;
        while attack > 0 {
            let Some(front) = self.pending_garbage.front_mut() else {
                break;
            };
            if front.lines <= attack {
                attack -= front.lines;
                canceled += front.lines;
                self.pending_garbage.pop_front();
            } else {
                front.lines -= attack;
                canceled += attack;
                attack = 0;
            }
        }
        (canceled, attack)
    }

    pub fn ready_garbage_lines(&self) -> u32 {
        self.pending_garbage
            .iter()
            .filter(|g| g.delay_ticks == 0)
            .map(|g| g.lines)
            .sum()
    }
}
