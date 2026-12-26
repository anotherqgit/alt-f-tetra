import type { Ruleset } from "./types";

export interface GridRunPerk {
  id: string;
  title: string;
  perkDesc: string;
  curseDesc: string;
  apply(rs: Ruleset): void;
}

export const GRID_RUN_PERKS: GridRunPerk[] = [
  {
    id: "multi-hold-wrap",
    title: "Cylinder + Extra Hold",
    perkDesc: "+1 Hold Slot & Wrap-Around Cylinder walls",
    curseDesc: "+20% Garbage Messiness",
    apply(rs) {
      rs.mechanics = { ...(rs.mechanics ?? {}), hold_slots: Math.min(3, Number(rs.mechanics?.hold_slots ?? 1) + 1), wrap_x: true };
      rs.combat.garbage_messiness = Math.min(100, rs.combat.garbage_messiness + 20);
    },
  },
  {
    id: "cascade-bombs",
    title: "Cascade & Bomb Core",
    perkDesc: "Cascade Gravity + 40% Bomb Garbage + Color Match",
    curseDesc: "2-Hole Garbage enabled",
    apply(rs) {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        cascade_gravity: true,
        bomb_garbage_chance_pct: 40,
        color_match_bonus: 2,
        garbage_holes_per_line: 2,
      };
    },
  },
  {
    id: "surge-reflect",
    title: "Surge & Spin Reflect",
    perkDesc: "B2B Surge Bank + 100% Full-Spin Reflect",
    curseDesc: "Rising Lava every 12s",
    apply(rs) {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        surge_b2b_bank: true,
        reflect_spin_pct: 100,
        ceiling_shrink_interval_ticks: 720,
      };
    },
  },
  {
    id: "hotzone-charge",
    title: "Hot-Zone Overcharge",
    perkDesc: "2x Bounty Hot-Zone Row + Charge Burst (every 3 Spins/Quads)",
    curseDesc: "Mirror Flip every 10 pieces",
    apply(rs) {
      rs.mechanics = {
        ...(rs.mechanics ?? {}),
        hot_zone_interval_ticks: 360,
        charge_threshold: 3,
        flip_board_every_n_pieces: 10,
      };
    },
  },
  {
    id: "morph-allspin",
    title: "Morph Hold & Full All-Spin",
    perkDesc: "All-Spin deals full spin attack + Morph Hold",
    curseDesc: "Ice Slide Floor enabled",
    apply(rs) {
      rs.rotation.spin_detection = "immobile_all_pieces";
      rs.mechanics = { ...(rs.mechanics ?? {}), morph_on_hold: true, slippery_floor: true };
    },
  },
  {
    id: "phantom-score",
    title: "Phantom Mastery",
    perkDesc: "+2 B2B Bonus & +10 Perfect Clear Bonus",
    curseDesc: "Blocks fade invisible after 1.5s",
    apply(rs) {
      rs.combat.attack_table.b2b_bonus += 2;
      rs.combat.attack_table.perfect_clear_bonus += 10;
      rs.mechanics = { ...(rs.mechanics ?? {}), invisible_after_ticks: 90 };
    },
  },
];

export function pickDraftChoices(wave: number): GridRunPerk[] {
  const out: GridRunPerk[] = [];
  const start = (wave * 2) % GRID_RUN_PERKS.length;
  for (let i = 0; i < 3; i++) {
    out.push(GRID_RUN_PERKS[(start + i) % GRID_RUN_PERKS.length]);
  }
  return out;
}
