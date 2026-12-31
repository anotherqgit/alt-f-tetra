# Alt-F-Tetra

block stacker game/client

## Gameplay Features
- **Solo Modes** (Sprint, Blitz, Cheese, Master 20G, Pentominoes, Non-Euclidean Topologies & Frontier Modes)
- **Galactic Conquest Campaign (18+1 Canonical Worlds & ∞ Uncharted Expanse)** — 6 Star Clusters × 3 living worlds with bespoke board geometries, Threat I–IV retroactive mastery, Reactive Shield-Break Sentinels, Reactor-budgeted VM Chip decks, Piece-Bag Forge, 3-Act Roguelike Cluster Expeditions (Ascension 1–20), 306 Terraformed Dual-Biome Hybrids, 180-Puzzle Constraint Vault, and the infinite quality-gated **Uncharted Expanse** (unlocked after defeating Hyperion Star)
- **Quickplay (ALT-TOWER)** — Endless altitude climb with 50-mod tech tree & async ghost beacons
- **Multiplayer & AI Bots** (default server is free hosting, plus `/api/frontier` Fallen Commander Bounties)
- **Training, Openers & Puzzles**
- **Ruleset Studio & Customization**
- **Touch Controls & Settings**
- **Replays & ZK Execution Receipts**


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
