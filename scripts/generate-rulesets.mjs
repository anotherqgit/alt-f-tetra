import fs from "node:fs";

const base = JSON.parse(fs.readFileSync("rulesets/standard-modern.json", "utf8"));
const clone = () => JSON.parse(JSON.stringify(base));

const specs = [
  [
    "cylinder-wrap.json",
    (r) => {
      r.name = "Cylinder Wrap";
      r.rotation.kick_table = { type: "srs_plus" };
      r.mechanics = {
        wrap_x: true,
        surge_b2b_bank: true,
        garbage_holes_per_line: 2,
      };
    },
  ],
  [
    "cascade-bombs.json",
    (r) => {
      r.name = "Cascade Bombs";
      r.combat.garbage_messiness = 60;
      r.mechanics = {
        cascade_gravity: true,
        bomb_garbage_chance_pct: 65,
        color_match_bonus: 2,
        garbage_holes_per_line: 2,
      };
    },
  ],
  [
    "phantom-invisible.json",
    (r) => {
      r.name = "Phantom Invisible";
      r.mechanics = {
        invisible_after_ticks: 45,
        hold_slots: 2,
        surge_b2b_bank: true,
        garbage_holes_per_line: 1,
      };
    },
  ],
  [
    "lava-squeeze.json",
    (r) => {
      r.name = "Rising Lava Squeeze";
      r.mechanics = {
        ceiling_shrink_interval_ticks: 540,
        hot_zone_interval_ticks: 420,
        garbage_holes_per_line: 2,
      };
    },
  ],
  [
    "twin-wells.json",
    (r) => {
      r.name = "Twin Wells Split";
      r.board.width = 11;
      r.mechanics = {
        split_column: 5,
        hold_slots: 2,
        morph_on_hold: true,
        garbage_holes_per_line: 2,
      };
    },
  ],
  [
    "armored-siege.json",
    (r) => {
      r.name = "Armored Siege";
      r.combat.garbage_delay_ticks = 45;
      r.mechanics = {
        armored_garbage_chance_pct: 70,
        reflect_spin_pct: 100,
        surge_b2b_bank: true,
        garbage_holes_per_line: 2,
      };
    },
  ],
  [
    "ice-finesse.json",
    (r) => {
      r.name = "Ice Rink & Finesse";
      r.mechanics = {
        slippery_floor: true,
        finesse_penalty_max_moves: 6,
        piece_gravity_weights: [400, 500, 100, 60, 60, 120, 120],
        garbage_holes_per_line: 2,
      };
    },
  ],
  [
    "rhythm-pulse.json",
    (r) => {
      r.name = "Rhythm BPM Lock";
      r.mechanics = {
        bpm_auto_drop_ticks: 90,
        hot_zone_interval_ticks: 360,
        charge_threshold: 3,
        garbage_holes_per_line: 2,
      };
    },
  ],
  [
    "chaos-decay.json",
    (r) => {
      r.name = "Decay & Mirror Chaos";
      r.mechanics = {
        decay_after_locks: 10,
        flip_board_every_n_pieces: 7,
        corrupt_queue_on_attack: true,
        garbage_holes_per_line: 3,
      };
    },
  ],
  [
    "zero-rot-sculptor.json",
    (r) => {
      r.name = "Zero-Rotation Morph";
      r.gravity.curve = [{ at: 0, rows_per_tick: 546 }];
      r.mechanics = {
        rotation_disabled: true,
        hold_slots: 3,
        morph_on_hold: true,
        cascade_gravity: true,
        garbage_holes_per_line: 2,
      };
    },
  ],
];

for (const [file, fn] of specs) {
  const r = clone();
  fn(r);
  fs.writeFileSync(`rulesets/${file}`, JSON.stringify(r, null, 2) + "\n");
}
console.log(`Generated ${specs.length} new fun rulesets!`);
