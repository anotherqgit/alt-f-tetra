---
name: rust-core-determinism
description: >-
  Guardrails and verification checklist for editing crates/core, crates/core-wasm,
  and crates/verifier-cli. Enforces no_std determinism, immutable Ruleset, complete
  state_hash(), safe integer math, and native-to-WASM parity.
---

# Rust Core Determinism & Safety Skill

Use this skill whenever modifying `crates/core`, `crates/core-wasm`, or `crates/verifier-cli`.

## Hard Invariants

1. **Strict `no_std + alloc` & Zero `unsafe`**:
   - `crates/core` must compile with `--no-default-features` and `#![forbid(unsafe_code)]`.
   - Never use `std::time`, `HashMap` iteration order (use `BTreeMap` or sorted `Vec`), or floating-point arithmetic inside deterministic simulation paths (`engine`, `board`, `combat`, `kicks`, `spins`, `randomizer`, `replay`).
2. **Immutable `Ruleset` During Simulation**:
   - Never mutate `self.ruleset` inside `GameState::step()`, `lock_active_piece()`, or mutator hooks.
   - Store dynamic per-match overrides (e.g. `effective_topology`, `effective_messiness`, `effective_max_lock_resets`) on `GameState` and include them in `state_hash()`.
3. **Complete `state_hash()` & Replay Determinism**:
   - Every new mutable field on `GameState` or `Board` MUST be hashed in `GameState::state_hash()` / `Board::hash_into()`.
   - When hashing sparse arrays, always include the element index alongside non-zero values (never skip zeros without indices).
   - Never add out-of-band gameplay mutations outside `step()` without a corresponding deterministic command in `Replay`.
4. **Zero-Panic Arithmetic & Bounds Safety**:
   - Use `checked_rem` / `checked_div` / `saturating_*` in `mechanics_vm.rs` (guard `i32::MIN % -1`).
   - Validate slice lengths (`rows.len() >= h + 4`, NNUE weight dimensions) before indexing.
   - Never let `StateDag` grow unboundedly across forked branches; always cap total nodes and clamp rollbacks safely.
5. **WASM ABI Hygiene**:
   - Keep `Cell -> u16` encoding in one single helper.
   - Avoid per-tick `JSON.parse` / `serde_json::to_string` in hot paths; prefer `u16` bitmasks and the zero-copy `sync_render_bin()` buffer.
   - Do not clone `GameState` + hash SHA-256 at 60Hz when Chrono-Fork / rollback is disabled.

## Required Verification Commands

```powershell
cargo test --workspace
cargo check -p alt-f-tetra-core --no-default-features
```
If `core-wasm` or `replay.rs` changed, also verify WASM parity:
```powershell
node scripts/verify-wasm-parity.mjs
```
