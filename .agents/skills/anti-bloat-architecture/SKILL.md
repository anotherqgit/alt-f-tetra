---
name: anti-bloat-architecture
description: >-
  Architectural discipline skill to prevent patch-on-patch bloat, duplicate
  subsystems, and stubbed features across Alt-F-Tetra.
---

# Anti-Bloat Architecture Skill

Consult this skill before adding any new file, game mode, bot engine, audio system, or UI controller.

## Hard Invariants

1. **Refactor In-Place — Never Stack Parallel Patch Layers**:
   - Do NOT create files named `*Overhaul.ts`, `*Rework.ts`, `*Frontier.ts`, `*Pro.ts`, `*Mega.ts`, `*Ultra.ts`, or `*V2.ts` that mutate an existing system from the outside.
   - Find the single owner module and refactor it cleanly (or split it into cohesive submodules under a folder).
2. **One Owner Per Subsystem**:
   - **1 Bot Engine**: Rust/WASM neural search (`wasmNeuralBridge.ts`) + single worker transport (`botWorker.ts`). Do not add competing TS bitboard search engines or hardcoded decision-tree critics.
   - **1 AudioContext**: Share a single `AudioContext` across SFX (`audio.ts`) and `.tpse` packs (`packs.ts`).
   - **1 Settings Store**: Persist user settings through a single versioned store (`web/src/state/settingsStore.ts`), not ad-hoc `localStorage` keys.
3. **No Fake / Stubbed Capabilities**:
   - Never ship modules whose names or comments claim WebGPU rollouts, AudioWorklet DSP, Web Workers, ZK proofs, or RL/Expectimax when the implementation is a `setTimeout`, `localStorage` wrapper, or trivial heuristic.
4. **Declarative Delta Rulesets**:
   - Do not duplicate `standard-modern.json` (747 lines) for variant modes. Store compact partial-override JSON patches merged onto `standard-modern.json` at load time.
5. **Typed Enums Over Magic IDs**:
   - Never introduce raw numeric IDs (`has_cmod(146)`, `SpecialGarbage(14)`). Use named Rust enums / TypeScript discriminated unions.
