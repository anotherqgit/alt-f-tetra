---
name: wasm-zero-copy-rendering
description: >-
  Performance and memory-safety rules for web/src/engine/, web/src/renderer/,
  and WASM bridges. Enforces zero-copy BinaryRenderView, WasmGame.free() cleanup,
  offscreen tile-atlas caching, and real Web Workers.
---

# WASM Zero-Copy & Rendering Skill

Use this skill whenever editing `web/src/wasmZeroCopy.ts`, `web/src/renderer.ts`, `web/src/wasmNeuralBridge.ts`, `web/src/main.ts` game loop, or Web Workers.

## Hard Invariants

1. **Zero-Copy Render Loop**:
   - Capture `InitOutput.memory` (`WebAssembly.Memory`) once when calling `initWasm()`.
   - Read board cells, active piece, ghost Y, and 4-bit neighbor masks directly from `readBinaryRenderAbi(game, wasmMemory)` during 60–240Hz rendering.
   - Never call `JSON.parse(game.snapshot_json())` repeatedly inside the per-frame render loop.
2. **Deterministic WASM Memory Lifecycle**:
   - Always call `.free()` on an existing `WasmGame` (or `WasmInputTranslator`) before overwriting or discarding it (including mode switches, restarts, and Tower floor transitions).
3. **Allocation-Free Canvas Hot Loops**:
   - Never query `document.body.classList` or `getElementById` inside per-cell canvas draw functions. Pass render flags (such as `semanticPatterns`) once per frame in a config object.
   - Cache parsed/tinted/shaded cell colors or pre-render offscreen tile sprites rather than allocating `rgb(...)` strings 200 times per frame.
4. **Real Off-Main-Thread Workers**:
   - Heavy search (bot futures, puzzle synthesis, replay stats) must run in a genuine Vite module Worker (`new Worker(new URL('./...worker.ts', import.meta.url), { type: 'module' })`), never a `setTimeout(r, 0)` facade on the main thread.
5. **Post-Placement Bot State Integrity**:
   - Any bot candidate returning `afterGrid` must reflect the board *after* locking the piece and clearing lines, never the pre-move snapshot.
