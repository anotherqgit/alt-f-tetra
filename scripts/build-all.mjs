#!/usr/bin/env node
/**
 * Cross-platform full build & verification pipeline for Alt-F-Tetra.
 *
 * Usage:
 *   node scripts/build-all.mjs
 *   node scripts/build-all.mjs --skip-tests --skip-parity --skip-relay
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const webDir = path.join(rootDir, "web");
const isWin = process.platform === "win32";
const npmBin = isWin ? "npm.cmd" : "npm";
const args = new Set(process.argv.slice(2));

const skipTests = args.has("--skip-tests");
const skipParity = args.has("--skip-parity");
const skipRelay = args.has("--skip-relay");

function run(label, cmd, cmdArgs, cwd = rootDir) {
  const start = Date.now();
  console.log(`\n==> ${label}`);
  console.log(`    $ ${cmd} ${cmdArgs.join(" ")}`);
  const execCmd = isWin && cmd.endsWith(".cmd") ? "cmd.exe" : cmd;
  const execArgs = isWin && cmd.endsWith(".cmd") ? ["/c", cmd, ...cmdArgs] : cmdArgs;
  const res = spawnSync(execCmd, execArgs, {
    cwd,
    stdio: "inherit",
    shell: false,
  });
  if (res.error) {
    console.error(`FAILED (${label}):`, res.error.message);
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error(`FAILED (${label}) with exit code ${res.status}`);
    process.exit(res.status ?? 1);
  }
  const sec = ((Date.now() - start) / 1000).toFixed(2);
  console.log(`    OK (${sec}s)`);
}

const totalStart = Date.now();

// 1. Rust tests & no_std check
if (!skipTests) {
  run("Rust workspace tests", "cargo", ["test", "--workspace"]);
  run("Rust core no_std check", "cargo", [
    "check",
    "-p",
    "alt-f-tetra-core",
    "--no-default-features",
  ]);
}

// 2. Build WASM release binary & generate web/node bindings
run("Build alt-f-tetra-core-wasm (release)", "cargo", [
  "build",
  "-p",
  "alt-f-tetra-core-wasm",
  "--target",
  "wasm32-unknown-unknown",
  "--release",
]);

const wasmPath = path.join(
  rootDir,
  "target",
  "wasm32-unknown-unknown",
  "release",
  "alt_f_tetra_core_wasm.wasm"
);

run("Generate Web WASM bindings (wasm-bindgen)", "wasm-bindgen", [
  wasmPath,
  "--target",
  "web",
  "--out-dir",
  path.join("web", "src", "wasm"),
]);

run("Generate Node WASM bindings (wasm-bindgen)", "wasm-bindgen", [
  wasmPath,
  "--target",
  "nodejs",
  "--out-dir",
  path.join("target", "wasm-node"),
]);

// 3. Native <-> WASM deterministic replay parity check
if (!skipParity) {
  run("Generate sample replay", "cargo", [
    "run",
    "-p",
    "alt-f-tetra-verifier",
    "--bin",
    "alt-f-tetra-verifier",
    "--",
    "--generate-sample",
    path.join("rulesets", "standard-modern.json"),
    path.join("target", "sample.replay.json"),
    "3000",
  ]);

  run("Verify sample replay (native)", "cargo", [
    "run",
    "-p",
    "alt-f-tetra-verifier",
    "--bin",
    "alt-f-tetra-verifier",
    "--",
    path.join("target", "sample.replay.json"),
  ]);

  run("Verify Native <-> WASM parity", process.execPath, [
    path.join("scripts", "verify-wasm-parity.mjs"),
  ]);
}

// 4. Build Relay Server (release)
if (!skipRelay) {
  run("Build alt-f-tetra-relay-server (release)", "cargo", [
    "build",
    "-p",
    "alt-f-tetra-relay-server",
    "--release",
  ]);
}

// 5. Build Web Client (TypeScript + Vite)
if (!fs.existsSync(path.join(webDir, "node_modules"))) {
  run("Install web dependencies", npmBin, ["install"], webDir);
}
run("Build web client (tsc + vite build)", npmBin, ["run", "build"], webDir);

const totalSec = ((Date.now() - totalStart) / 1000).toFixed(2);
console.log(`\n========================================`);
console.log(`ALL BUILDS & CHECKS PASSED in ${totalSec}s`);
console.log(`========================================`);
