use alloc::string::String;
use alloc::vec::Vec;
use serde::{Deserialize, Serialize};

/// Event hooks that can invoke a deterministic sandboxed Mechanics VM program.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VmTrigger {
    OnTick,
    OnPieceLock,
    OnLineClear,
    OnFullSpin,
    OnHold,
    OnGarbageReceived,
}

/// Deterministic, fuel-metered bytecode instructions for the embedded Mechanics VM.
/// Pure integer math, zero allocation, zero unsafe, 100% Native <-> WASM identical.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum VmOp {
    /// Push an immediate i32 constant onto the operand stack.
    PushConst { val: i32 },
    /// Load a live game register onto the stack:
    /// 0=tick, 1=b2b, 2=combo, 3=lines_cleared_now, 4=stack_height, 5=piece_idx, 6=pending_garbage, 7=charge_meter
    LoadReg { reg: u8 },
    /// Arithmetic / comparison (pops `b`, pops `a`, pushes `a <op> b`).
    Add,
    Sub,
    Mul,
    Mod,
    Eq,
    Ge,
    Le,
    And,
    /// Conditional halt: pops top of stack; if == 0, halts program immediately.
    RequireTrue,
    /// Effects (pops argument if needed):
    /// Pops `amount` and adds bonus attack to the current clear.
    EmitAddAttack,
    /// Pops `ticks` and freezes gravity for `ticks`.
    EmitFreezeGravity,
    /// Pops `lines` and queues self-garbage.
    EmitSelfGarbage,
    /// Pops `amount` and adds bonus score.
    EmitAddScore,
    /// Pops `amount` and adds Chrono / Charge meter.
    EmitAddCharge,
    /// Shifts the bounty Hot-Zone row immediately.
    EmitShiftHotZone,
    /// Triggers a horizontal Railgun laser clear on the row popped from stack.
    EmitRailgunRow,
    /// Clears up to `count` (1..=4) bottom rows cleanly.
    EmitClearBottomRow,
    /// Heals (removes) up to `lines` (1..=8) bottom garbage rows.
    EmitHealGarbage,
    /// Cancels up to `lines` (1..=8) pending incoming garbage lines.
    EmitShieldPending,
    /// Deals direct bonus damage (1..=32) to an active Sentinel boss.
    EmitBossDamage,
}

/// A sandboxed, content-hashed mechanics plugin program embedded in a `Ruleset`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct MechanicsProgram {
    pub name: String,
    pub trigger: VmTrigger,
    /// Hard deterministic fuel cap per execution (prevents infinite loops / DoS).
    #[serde(default = "default_fuel")]
    pub max_fuel: u32,
    pub ops: Vec<VmOp>,
}

fn default_fuel() -> u32 {
    64
}

/// Read-only snapshot of live match registers passed into the VM.
#[derive(Debug, Clone, Copy, Default)]
pub struct VmRegisters {
    pub tick: i32,
    pub b2b: i32,
    pub combo: i32,
    pub lines_cleared_now: i32,
    pub stack_height: i32,
    pub piece_idx: i32,
    pub pending_garbage: i32,
    pub charge_meter: i32,
}

/// Deterministic side-effects emitted by executing one or more `MechanicsProgram`s.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct VmEffects {
    pub bonus_attack: u32,
    pub freeze_gravity_ticks: u32,
    pub self_garbage: u32,
    pub bonus_score: u64,
    pub bonus_charge: u32,
    pub shift_hot_zone: bool,
    pub railgun_rows: Vec<usize>,
    pub clear_bottom_rows: u32,
    pub heal_garbage: u32,
    pub shield_pending: u32,
    pub bonus_boss_damage: u32,
    pub fuel_used: u32,
}

/// Executes a single `MechanicsProgram` deterministically under strict fuel metering.
pub fn execute_program(prog: &MechanicsProgram, regs: &VmRegisters, out: &mut VmEffects) {
    let mut stack: [i32; 32] = [0; 32];
    let mut sp: usize = 0;
    let max_fuel = prog.max_fuel.min(256);
    let mut fuel: u32 = 0;

    let push = |stack: &mut [i32; 32], sp: &mut usize, v: i32| {
        if *sp < stack.len() {
            stack[*sp] = v;
            *sp += 1;
        }
    };
    let pop = |stack: &mut [i32; 32], sp: &mut usize| -> i32 {
        if *sp > 0 {
            *sp -= 1;
            stack[*sp]
        } else {
            0
        }
    };

    for &op in &prog.ops {
        if fuel >= max_fuel {
            break;
        }
        fuel += 1;

        match op {
            VmOp::PushConst { val } => push(&mut stack, &mut sp, val),
            VmOp::LoadReg { reg } => {
                let v = match reg {
                    0 => regs.tick,
                    1 => regs.b2b,
                    2 => regs.combo,
                    3 => regs.lines_cleared_now,
                    4 => regs.stack_height,
                    5 => regs.piece_idx,
                    6 => regs.pending_garbage,
                    7 => regs.charge_meter,
                    _ => 0,
                };
                push(&mut stack, &mut sp, v);
            }
            VmOp::Add => {
                let b = pop(&mut stack, &mut sp);
                let a = pop(&mut stack, &mut sp);
                push(&mut stack, &mut sp, a.saturating_add(b));
            }
            VmOp::Sub => {
                let b = pop(&mut stack, &mut sp);
                let a = pop(&mut stack, &mut sp);
                push(&mut stack, &mut sp, a.saturating_sub(b));
            }
            VmOp::Mul => {
                let b = pop(&mut stack, &mut sp);
                let a = pop(&mut stack, &mut sp);
                push(&mut stack, &mut sp, a.saturating_mul(b));
            }
            VmOp::Mod => {
                let b = pop(&mut stack, &mut sp);
                let a = pop(&mut stack, &mut sp);
                push(&mut stack, &mut sp, if b != 0 { a % b } else { 0 });
            }
            VmOp::Eq => {
                let b = pop(&mut stack, &mut sp);
                let a = pop(&mut stack, &mut sp);
                push(&mut stack, &mut sp, i32::from(a == b));
            }
            VmOp::Ge => {
                let b = pop(&mut stack, &mut sp);
                let a = pop(&mut stack, &mut sp);
                push(&mut stack, &mut sp, i32::from(a >= b));
            }
            VmOp::Le => {
                let b = pop(&mut stack, &mut sp);
                let a = pop(&mut stack, &mut sp);
                push(&mut stack, &mut sp, i32::from(a <= b));
            }
            VmOp::And => {
                let b = pop(&mut stack, &mut sp);
                let a = pop(&mut stack, &mut sp);
                push(&mut stack, &mut sp, i32::from(a != 0 && b != 0));
            }
            VmOp::RequireTrue => {
                if pop(&mut stack, &mut sp) == 0 {
                    break;
                }
            }
            VmOp::EmitAddAttack => {
                let v = pop(&mut stack, &mut sp).clamp(0, 64) as u32;
                out.bonus_attack = out.bonus_attack.saturating_add(v);
            }
            VmOp::EmitFreezeGravity => {
                let v = pop(&mut stack, &mut sp).clamp(0, 600) as u32;
                out.freeze_gravity_ticks = out.freeze_gravity_ticks.max(v);
            }
            VmOp::EmitSelfGarbage => {
                let v = pop(&mut stack, &mut sp).clamp(0, 20) as u32;
                out.self_garbage = out.self_garbage.saturating_add(v);
            }
            VmOp::EmitAddScore => {
                let v = pop(&mut stack, &mut sp).clamp(0, 100_000) as u64;
                out.bonus_score = out.bonus_score.saturating_add(v);
            }
            VmOp::EmitAddCharge => {
                let v = pop(&mut stack, &mut sp).clamp(0, 10) as u32;
                out.bonus_charge = out.bonus_charge.saturating_add(v);
            }
            VmOp::EmitShiftHotZone => {
                out.shift_hot_zone = true;
            }
            VmOp::EmitRailgunRow => {
                let row = pop(&mut stack, &mut sp);
                if row >= 0 && (row as usize) < 40 {
                    out.railgun_rows.push(row as usize);
                }
            }
            VmOp::EmitClearBottomRow => {
                let v = pop(&mut stack, &mut sp).clamp(0, 4) as u32;
                out.clear_bottom_rows = out.clear_bottom_rows.saturating_add(v).min(4);
            }
            VmOp::EmitHealGarbage => {
                let v = pop(&mut stack, &mut sp).clamp(0, 8) as u32;
                out.heal_garbage = out.heal_garbage.saturating_add(v).min(8);
            }
            VmOp::EmitShieldPending => {
                let v = pop(&mut stack, &mut sp).clamp(0, 8) as u32;
                out.shield_pending = out.shield_pending.saturating_add(v).min(8);
            }
            VmOp::EmitBossDamage => {
                let v = pop(&mut stack, &mut sp).clamp(0, 32) as u32;
                out.bonus_boss_damage = out.bonus_boss_damage.saturating_add(v).min(32);
            }
        }
    }
    out.fuel_used = out.fuel_used.saturating_add(fuel);
}
