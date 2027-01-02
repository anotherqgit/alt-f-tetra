---
name: input-and-mobile-ergonomics
description: >-
  Guardrails for keyboard shortcuts, gamepad handling, and mobile touch controls
  in web/src/touchControls.ts, web/src/menuRework.ts, and web/src/uiEngine.ts.
---

# Input & Mobile Ergonomics Skill

Use this skill whenever editing touch controls, keyboard shortcuts, or gamepad listeners in `web/src/`.

## Hard Invariants

1. **Mobile Touch Layout Safety (375px–414px)**:
   - Default touch button coordinates must keep every button inside safe-area bounds (no negative/clipped edges) and maintain at least `sizePx + 10px` center-to-center spacing between adjacent buttons.
   - Destructive actions like Restart (`tc-rst`) must live away from primary movement thumbs and require a `>= 500ms` hold guard before firing.
2. **Pointer Lifecycle & Multi-Touch Correctness**:
   - Reference-count active `pointerId`s per gameplay action so releasing one finger while another holds the same action never drops the input.
   - Always clean up `pointermove` / drag listeners on both `pointerup` AND `pointercancel`.
3. **Input-Focus Guards on Global Shortcuts**:
   - Never fire global gameplay/modal hotkeys (`R`, `W`, `Z`, `Space`, etc.) when focus is inside an `<input>`, `<textarea>`, `<select>`, or `contenteditable` element.
   - Pressing `Escape` on a post-game modal must return cleanly to the menu or expose visible navigation controls — never strand the user on a frozen canvas.
4. **Event-Driven Gamepad Polling**:
   - Start gamepad RAF polling only on `gamepadconnected` and stop on `gamepaddisconnected` when no gamepads remain.
