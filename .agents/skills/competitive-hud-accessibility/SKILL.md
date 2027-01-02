---
name: competitive-hud-accessibility
description: >-
  Guardrails for unified z-index layering, keyboard focus traps, focus rings,
  contrast, and reduced-motion accessibility in web/src/styles/ and web/src/ui/.
---

# Competitive HUD & Accessibility Skill

Use this skill whenever editing overlays, modals, CSS z-indices, or focus management in `web/`.

## Hard Invariants

1. **Single Unified Z-Index Scale (`web/src/styles/tokens.css`)**:
   - All z-indices across both `tokens.css` and `styles.css` must respect one monotonic scale: `--z-hud < --z-touch < --z-drawer < --z-modal < --z-palette < --z-toast`.
   - Never hardcode arbitrary z-index values that bury `OverlayHost` or toasts underneath legacy HUD or CRT overlays.
2. **Keyboard Focus & Modal Trapping**:
   - Every interactive element (`.menu-card`, `.mode-card`, `.btn`, `.fh-btn`, `.sector-tab`, `.region-node-btn`, `.tower-mod-btn`, `.bot-scan-row`, `.cmd-item`, `summary`, `input[type="checkbox"]`) must have a visible `:focus-visible` outline.
   - Modals and command palettes in `OverlayHost.tsx` must trap `Tab`/`Shift+Tab` focus while open and restore focus on close.
3. **Contrast & Motion**:
   - Keep HUD labels at WCAG AA contrast (`>= 4.5:1`); avoid stacking low `opacity` on already-muted text.
   - Provide `@media (prefers-reduced-motion: reduce)` and `[data-reduced-motion="true"]` CSS rules disabling non-essential transitions and animations.
