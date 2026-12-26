# Alt-F-Tetra

A modern, trademark-safe, **100% deterministic**, maximally configurable block-stacking game engine, star-gated Sentinel campaign, and decentralized multiplayer platform built with Rust, WebAssembly, and TypeScript.

## Highlights

- **100% Deterministic Headless Core (`crates/core`):** `#![no_std]`-friendly, `#![forbid(unsafe_code)]`, Q16.16 fixed-point arithmetic (`Fixed16`, zero floats), and separate seeded `ChaCha8Rng` streams for piece generation vs. garbage hole generation.
- **Content-Addressed JSON Rulesets (`rulesets/`):** Board geometry, custom polyominoes, bag/history/weighted randomizers, SRS/SRS+/ARS/custom kicks, 3-corner T-spin & immobile all-spin detection, gravity curves, lock delay/resets, combat/garbage rules, and win conditions driven by a canonical SHA-256-hashed manifest.
- **Star-Gated Campaign (*The Grid Protocol*):** 5 star-gated Sectors (25 handcrafted missions + 5 deterministic Sentinel bosses) backed by `ScenarioConfig` (`initial_board`, `fixed_queue`, `SentinelConfig`) inside `crates/core`, so every campaign clear and boss fight is 100% replay-verifiable.
- **Solo Modes, Procedural Audio & Accessibility:** 40-Line Sprint, 2-Minute Blitz, Cheese Dig, Master 20G, Pentomino Chaos, UTC-seeded Daily Mutator, Web Audio synth SFX driven by `SimEvent`s, Handling presets, Colorblind-safe pattern palette, and Reduced Motion mode.
- **Decentralized Multiplayer:** Local Ed25519 identities, commit-reveal RNG seed agreement (`SHA256(sorted_nonces)`), WebRTC DataChannel P2P with WebSocket relay fallback, periodic `state_hash()` desync detection, and federated room discovery (`/federation/rooms`).

---

## Quick Start

### 1. Run Rust Tests
```bash
cargo test --workspace
cargo check -p alt-f-tetra-core --no-default-features
```

### 2. Build WebAssembly & Verify Native <-> WASM Parity
```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.100 --locked

cargo build -p alt-f-tetra-core-wasm --target wasm32-unknown-unknown --release
wasm-bindgen target/wasm32-unknown-unknown/release/alt_f_tetra_core_wasm.wasm --target web --out-dir web/src/wasm
wasm-bindgen target/wasm32-unknown-unknown/release/alt_f_tetra_core_wasm.wasm --target nodejs --out-dir target/wasm-node

cargo run -p alt-f-tetra-verifier -- --generate-sample rulesets/standard-modern.json target/sample.replay.json 3000
cargo run -p alt-f-tetra-verifier -- target/sample.replay.json
node scripts/verify-wasm-parity.mjs
```

### 3. Run the Web Client
```bash
cd web
npm install
npm run dev
```

### 4. Run the Relay / Signaling Server Locally or via Docker
```bash
cargo run -p alt-f-tetra-relay-server -- --bind 0.0.0.0:8080 --server-id alt-f-tetra-local
```
Or with Docker Compose (2-node federated mesh):
```bash
docker compose up --build
```
