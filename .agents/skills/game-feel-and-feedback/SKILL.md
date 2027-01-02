---
name: game-feel-and-feedback
description: >-
  Guardrails for competitive block-stacker juice, VFX defaults, danger cues,
  and non-overlapping HUD feedback in web/src/renderer.ts and web/src/fxEngine.ts.
---

# Game Feel & Feedback Skill

Use this skill whenever editing `web/src/fxEngine.ts`, `web/src/renderer.ts`, or gameplay callouts/VFX presets.

## Hard Invariants

1. **Readable Defaults Over Excessive Juice**:
   - Default VFX preset for new players must be `pro` (controlled screen shake, crisp particles), never `arcade` (which degrades high-PPS eye tracking). Keep `arcade` as an opt-in preset.
2. **Competitive Danger & Lock Feedback**:
   - Render spawn-zone X danger markers (columns 3–6) whenever the stack reaches the top 4 visible rows.
   - Display lock-delay progress clearly and show remaining move-reset pips when lock-reset count is active so players are never surprise-locked.
3. **Non-Overlapping Callouts**:
   - Left-column HUD stats (`Hold`, `FT/Clock`, `Stats`) must reserve a dedicated bottom-left callout zone (stop above `boardY + boardH - 96`) so `clearBanner` (`T-SPIN`, `B2B`, `COMBO`) never draws on top of live stats.
4. **Reduced Motion Compliance**:
   - Honor both `settingsStore.reducedMotion` and `window.matchMedia("(prefers-reduced-motion: reduce)")` by disabling screen shake, spring bounce, and decorative pulse animations.
