import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const wasmPkgPath = path.resolve("target/wasm-node/alt_f_tetra_core_wasm.js");
const replayPath = path.resolve("target/sample.replay.json");

const wasm = require(wasmPkgPath);
const replayJson = fs.readFileSync(replayPath, "utf8");
const replay = JSON.parse(replayJson);

const resJson = wasm.verify_replay(replayJson);
const res = JSON.parse(resJson);

if (!res.passed) {
  console.error("WASM parity FAILED:", res.error);
  process.exit(1);
}

if (res.computed_final_state_hash !== replay.final_state_hash) {
  console.error(
    `Hash mismatch! native=${replay.final_state_hash} wasm=${res.computed_final_state_hash}`
  );
  process.exit(1);
}

console.log("Alt-F-Tetra WASM <-> Native parity PASSED!");
console.log("  ruleset_hash    :", res.computed_ruleset_hash);
console.log("  final_state_hash:", res.computed_final_state_hash);
console.log("  ticks           :", res.player_stats[0].final_tick);
