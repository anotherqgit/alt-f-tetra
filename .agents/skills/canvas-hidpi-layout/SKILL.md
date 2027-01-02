---
name: canvas-hidpi-layout
description: >-
  Guardrails for HiDPI DPR canvas rendering, exact aspect-ratio clamping,
  pointer-to-cell hit testing, and responsive play-stage breakpoints in web/.
---

# Canvas HiDPI & Responsive Layout Skill

Use this skill whenever editing `#game-canvas` sizing, `applyBoardSize()`, `renderGame()`, or responsive play-stage CSS.

## Hard Invariants

1. **HiDPI / Retina DPR Scaling**:
   - Multiply intrinsic `canvas.width` and `canvas.height` by `dpr = Math.min(2, window.devicePixelRatio || 1)` and apply `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)` before drawing in logical CSS pixels (`560 x 680`).
2. **Exact Aspect-Ratio Clamping (No Letterbox Drift)**:
   - When sizing `#game-canvas` in `applyBoardSize()`, compute `fit` clamped against both viewport width and `window.innerHeight - 90` so `style.width / style.height` always equals `560 / 680` exactly. Never rely on `object-fit: contain` letterboxing, which breaks Sandbox Paint pointer-to-cell coordinates.
3. **Non-Overlapping Side Panels**:
   - Fixed side panels (like `.puzzle-obj-panel`) must collapse/reposition below `1140px` viewport width so they never overlap the centered 560px board or Next Queue on 1024px laptops.
