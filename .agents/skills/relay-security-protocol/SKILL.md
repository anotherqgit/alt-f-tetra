---
name: relay-security-protocol
description: >-
  Guardrails for editing crates/protocol and crates/relay-server. Enforces
  authenticated sessions, per-room locking, split control/input channels,
  bounded memory, length-prefixed signing, and graceful shutdown.
---

# Relay Server Security & Protocol Skill

Use this skill whenever modifying `crates/protocol`, `crates/relay-server`, `Dockerfile`, or `docker-compose.yml`.

## Hard Invariants

1. **Identity & Session Safety**:
   - Bind every WebSocket to a monotonic `conn_id: u64` and a `CancellationToken`.
   - Validate canonical lowercase 64-char hex Ed25519 pubkeys; verify signatures whenever provided (and enforce challenge-response auth on authenticated flows).
   - On duplicate pubkey join, close the older connection; in `leave_room`, only remove from `room.peers` when `peer.conn_id == session.conn_id`.
   - On kick/ban, trigger the peer's `CancellationToken` to close their socket immediately. Every room handler must verify `room.peers.contains_key(&auth_pk)` and `current_room == Some(room_id)`.
2. **Concurrency & Backpressure**:
   - Never hold any `RwLock` / `Mutex` guard across `.await`.
   - Never take a global write lock across all rooms for per-room 240Hz `RelayInput` traffic; use per-room `Arc<RwLock<Room>>` inside a concurrent map.
   - Keep outbound peer delivery split into a reliable `control_tx` (lifecycle, seed, round end, kick) and a droppable `input_tx` (240Hz input frames), multiplexed with `tokio::select! { biased; ... }`.
3. **DoS & Memory Bounds**:
   - Explicitly cap `WebSocketUpgrade::max_message_size` and `max_frame_size` (e.g. 320 KiB).
   - Cap `rooms`, `frontier_bounties`, `matchmaking_queue`, `room.banned`, `room.muted`, `round_input_log`, and `RtcSignal` payload size.
   - Use tiered token-bucket costs (binary input = 1, chat = 30, rules = 100, spectate catchup = 300).
4. **Protocol Canonicalization**:
   - Version protocol changes with `PROTOCOL_VERSION`.
   - Length-prefix every variable-length field in signing payloads (`u32::to_le_bytes(len) + bytes`) to prevent delimiter injection.
   - Prefer typed `#[serde(rename_all = "snake_case")]` enums over raw strings.
5. **Operations & Deployment**:
   - Handle both `SIGINT` and `SIGTERM` cleanly, propagating shutdown to background federation tasks and open sockets.
   - Run containers as a non-root user with `HEALTHCHECK` and memory/CPU limits.

## Required Verification Commands

```powershell
cargo test -p alt-f-tetra-protocol -p alt-f-tetra-relay-server
cargo check --workspace --all-targets
```
