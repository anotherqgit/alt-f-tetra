import { render } from "preact";
import { OverlayHost } from "./overlays/OverlayHost";

let mounted = false;

/**
 * Mounts the hypermodern Preact + @preact/signals UI shell into a dedicated
 * `#preact-shell-root` container without interfering with the `#tab-play` canvas.
 */
export function mountHypermodernShell(): void {
  if (mounted || typeof document === "undefined") return;
  let root = document.getElementById("preact-shell-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "preact-shell-root";
    document.body.appendChild(root);
  }
  render(<OverlayHost />, root);
  mounted = true;
}
