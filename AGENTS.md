# Alt-F-Tetra Agent Engineering Guide

This repository is a deterministic Rust + WebAssembly + TypeScript block-stacking engine and multiplayer client.

## Core Principles
- **Modular & Small Files**: Keep new modules under ~300 lines. Refactor in-place rather than layering `*Overhaul`/`*Rework`/`*Pro` patch files.
- **Zero Bloat / No Stubs**: Do not add fake workers, fake GPU/DSP/ZK stubs, or duplicate bot/audio/settings engines.
- **Deterministic Rust Core**: `crates/core` is `no_std + alloc`, `#![forbid(unsafe_code)]`, and integer-only in simulation paths. Never mutate `Ruleset` mid-game; keep `state_hash()` complete.
- **Secure Relay Server**: Enforce `conn_id`, room membership, bounded maps/frames, per-room locking, and split `control_tx`/`input_tx` channels.
- **Hypermodern UI**: Build new UI in `web/src/ui/` using Preact + `@preact/signals`, `@layer` CSS design tokens (`web/src/styles/tokens.css`), and `OverlayHost.tsx`.

## Project Skills (Load When Relevant)
- `.agents/skills/rust-core-determinism/SKILL.md`
- `.agents/skills/relay-security-protocol/SKILL.md`
- `.agents/skills/hypermodern-ui-component/SKILL.md`
- `.agents/skills/wasm-zero-copy-rendering/SKILL.md`
- `.agents/skills/anti-bloat-architecture/SKILL.md`
- `.agents/skills/game-feel-and-feedback/SKILL.md`
- `.agents/skills/input-and-mobile-ergonomics/SKILL.md`
- `.agents/skills/canvas-hidpi-layout/SKILL.md`
- `.agents/skills/competitive-hud-accessibility/SKILL.md`
