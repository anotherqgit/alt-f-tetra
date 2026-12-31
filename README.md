# Alt-F-Tetra


[![Play now!](https://shields.io)](https://anotherqgit.github.io/alt-f-tetra/)


block stacker game/client

## Some of the Gameplay Features
- **Solo Modes**
- **Galactic Conquest Campaign** 
- **Quickplay (ALT-TOWER)**
- **Multiplayer & AI Bots**
- **Training, Openers & Puzzles**
- **Ruleset Studio & Customization**
- **Touch Controls & Settings**
- **Replays & ZK Execution Receipts**


## Running Yourself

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
