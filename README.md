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

### Build Everything (Rust + WASM + Parity + Relay + Web)
Prerequisites (one-time):
```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.100 --locked
```
Run the full build & verification script:
```bash
node scripts/build-all.mjs
```
Optional flags: `--skip-tests`, `--skip-parity`, `--skip-relay`.

### Run the Web Client (Dev)
```bash
cd web
npm install
npm run dev
```

### Run the Relay / Signaling Server Locally or via Docker
```bash
cargo run -p alt-f-tetra-relay-server -- --bind 0.0.0.0:8080 --server-id alt-f-tetra-local
```
Or with Docker Compose (2-node federated mesh):
```bash
docker compose up --build
```
