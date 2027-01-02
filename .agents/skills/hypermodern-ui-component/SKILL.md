---
name: hypermodern-ui-component
description: >-
  Architecture and styling rules for building hypermodern UX/UI in web/src/ui/
  and web/src/styles/. Enforces Preact + @preact/signals, <=300 LOC components,
  @layer CSS tokens, unified OverlayHost, and zero imperative DOM patching.
---

# Hypermodern UI Component Skill

Use this skill whenever creating or modifying UI screens, overlays, settings, or styles in `web/`.

## Hard Invariants

1. **Component Modularity (<= 300 LOC)**:
   - Every screen or component in `web/src/ui/` must be a focused Preact component under 300 lines.
   - State lives in reactive `@preact/signals` stores (`web/src/state/`), never scattered across `localStorage`, `document.body.dataset`, or DOM input `.value` attributes.
   - Never add new `document.getElementById`, `.innerHTML =`, or `(app as unknown as ...)` casts in UI code.
2. **Design System & CSS Cascade Layers (`web/src/styles/tokens.css`)**:
   - Use `@layer reset, tokens, base, components, archetypes, overrides;`.
   - Express visual archetypes (`orbital`, `obsidian`, `crt`, `tournament`) strictly by overriding CSS custom properties (`--surface-*`, `--border-*`, `--accent-*`, `--blur-*`, `--radius-*`), never by repeating selector lists or `!important`.
   - Zero inline `style="..."` attributes for static styling and zero `#id` CSS selectors.
   - Use only tokenized z-index layers (`--z-hud`, `--z-drawer`, `--z-modal`, `--z-palette`, `--z-toast`).
3. **Unified Input & Overlay Stack**:
   - All modals, drawers, command palettes, and toasts mount through `OverlayHost.tsx` with a single deterministic `Escape` priority stack.
   - Never attach raw `window.addEventListener("keydown")` in individual UI components.
4. **Zero Idle RAF Loops**:
   - Never run a permanent 60fps `requestAnimationFrame` loop for menus or disconnected gamepads.
   - Always cancel `requestAnimationFrame` and remove listeners in component cleanup (`useEffect` return).

## Required Verification Commands

```powershell
Push-Location web; node .\node_modules\typescript\bin\tsc --noEmit; npm run build; Pop-Location
```
