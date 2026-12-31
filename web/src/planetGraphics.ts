import type { PlanetBiomeId } from "./types";

/**
 * Renders a stylized procedural SVG graphic for any of the 10 Planetary Biomes.
 * Conquered planets glow with a bright white liberation halo; hostile planets show a subtle crimson threat ring.
 */
export function renderPlanetSvg(
  biome: PlanetBiomeId,
  accent: string,
  conquered: boolean,
  size = 64
): string {
  const haloColor = conquered ? "#ffffff" : "rgba(248, 113, 113, 0.55)";
  const haloDash = conquered ? "" : `stroke-dasharray="4 3"`;
  const uid = `${biome}-${conquered ? "c" : "h"}-${size}`;

  let details = "";
  switch (biome) {
    case "terra":
      details = `
        <path d="M16 32 Q28 24 40 30 T52 38" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="2.5" stroke-linecap="round"/>
        <circle cx="24" cy="24" r="4" fill="rgba(255,255,255,0.28)"/>
        <circle cx="40" cy="40" r="5" fill="rgba(255,255,255,0.22)"/>
      `;
      break;
    case "orbita":
      details = `
        <ellipse cx="32" cy="32" rx="28" ry="8" transform="rotate(-18 32 32)" fill="none" stroke="${accent}" stroke-width="2.4" opacity="0.9"/>
        <ellipse cx="32" cy="32" rx="23" ry="6" transform="rotate(-18 32 32)" fill="none" stroke="#ffffff" stroke-width="1" opacity="0.45"/>
      `;
      break;
    case "pyroclast":
      details = `
        <path d="M18 26 L28 31 L24 41 L36 37 L46 43" fill="none" stroke="#fb923c" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M26 18 L34 25 L45 22" fill="none" stroke="#f87171" stroke-width="1.8" stroke-linecap="round"/>
      `;
      break;
    case "glacies":
      details = `
        <path d="M19 20 Q32 14 45 20 Q32 24 19 20 Z" fill="#ecfeff" opacity="0.85"/>
        <path d="M21 45 Q32 50 43 45 Q32 42 21 45 Z" fill="#cffafe" opacity="0.7"/>
        <line x1="20" y1="32" x2="44" y2="32" stroke="#67e8f9" stroke-width="1.5" opacity="0.6"/>
      `;
      break;
    case "umbra":
      details = `
        <circle cx="36" cy="30" r="15" fill="#080809" opacity="0.88"/>
        <circle cx="32" cy="32" r="17" fill="none" stroke="#c084fc" stroke-width="1.6" opacity="0.7"/>
      `;
      break;
    case "bifurca":
      details = `
        <circle cx="24" cy="32" r="11" fill="${accent}" opacity="0.9"/>
        <circle cx="41" cy="32" r="9" fill="#e4e4e7" opacity="0.85"/>
        <line x1="32" y1="15" x2="32" y2="49" stroke="#ffffff" stroke-width="1.4" stroke-dasharray="2 2" opacity="0.7"/>
      `;
      break;
    case "architecta":
      details = `
        <polygon points="32,14 48,23 48,41 32,50 16,41 16,23" fill="none" stroke="#38bdf8" stroke-width="1.8"/>
        <line x1="16" y1="32" x2="48" y2="32" stroke="rgba(255,255,255,0.45)" stroke-width="1.2"/>
        <line x1="32" y1="14" x2="32" y2="50" stroke="rgba(255,255,255,0.45)" stroke-width="1.2"/>
      `;
      break;
    case "altria":
      details = `
        <ellipse cx="32" cy="32" rx="25" ry="9" transform="rotate(28 32 32)" fill="none" stroke="#a78bfa" stroke-width="1.8"/>
        <ellipse cx="32" cy="32" rx="25" ry="9" transform="rotate(-28 32 32)" fill="none" stroke="#38bdf8" stroke-width="1.8"/>
      `;
      break;
    case "tecton":
      details = `
        <path d="M16 30 L27 27 L34 35 L48 31" fill="none" stroke="#f59e0b" stroke-width="2.4"/>
        <path d="M22 42 L33 36 L41 44" fill="none" stroke="#fbbf24" stroke-width="1.6"/>
      `;
      break;
    case "penta":
      details = `
        <polygon points="32,14 37,26 49,26 39,34 43,46 32,39 21,46 25,34 15,26 27,26" fill="none" stroke="#f472b6" stroke-width="1.8"/>
      `;
      break;
    case "nebula":
      details = `
        <path d="M14 28 Q26 18 38 28 T50 24" fill="none" stroke="#f0abfc" stroke-width="2.4" opacity="0.85"/>
        <path d="M16 39 Q28 45 42 35 T52 40" fill="none" stroke="#38bdf8" stroke-width="2" opacity="0.75"/>
      `;
      break;
    case "chronos":
      details = `
        <circle cx="32" cy="32" r="13" fill="none" stroke="#fde047" stroke-width="1.5" stroke-dasharray="3 2"/>
        <line x1="32" y1="32" x2="32" y2="21" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>
        <line x1="32" y1="32" x2="41" y2="36" stroke="#fde047" stroke-width="1.8" stroke-linecap="round"/>
      `;
      break;
    case "verdan":
      details = `
        <path d="M18 36 Q26 22 36 30 T48 24" fill="none" stroke="#4ade80" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="24" cy="38" r="3" fill="#86efac" opacity="0.8"/>
        <circle cx="40" cy="24" r="3.5" fill="#22c55e" opacity="0.75"/>
      `;
      break;
    case "magnetar":
      details = `
        <ellipse cx="32" cy="32" rx="26" ry="12" fill="none" stroke="#60a5fa" stroke-width="1.6" opacity="0.8"/>
        <ellipse cx="32" cy="32" rx="12" ry="26" fill="none" stroke="#f43f5e" stroke-width="1.6" opacity="0.8"/>
      `;
      break;
    case "obsidian":
      details = `
        <polygon points="32,16 46,28 41,46 23,46 18,28" fill="none" stroke="#a1a1aa" stroke-width="2"/>
        <path d="M24 28 L32 35 L40 28" fill="none" stroke="#f97316" stroke-width="1.8"/>
      `;
      break;
    case "aether":
      details = `
        <path d="M16 30 Q24 22 32 28 Q40 20 48 30" fill="none" stroke="#e0f2fe" stroke-width="2.4" stroke-linecap="round"/>
        <path d="M18 40 Q32 34 46 40" fill="none" stroke="#bae6fd" stroke-width="2" stroke-linecap="round" opacity="0.75"/>
      `;
      break;
    case "prism":
      details = `
        <polygon points="32,14 48,44 16,44" fill="none" stroke="#f472b6" stroke-width="1.8"/>
        <polygon points="32,20 43,40 21,40" fill="none" stroke="#38bdf8" stroke-width="1.4" opacity="0.85"/>
      `;
      break;
    case "mercator":
      details = `
        <rect x="20" y="20" width="24" height="24" rx="3" fill="none" stroke="#fbbf24" stroke-width="1.8"/>
        <line x1="20" y1="32" x2="44" y2="32" stroke="#fde047" stroke-width="1.4" opacity="0.85"/>
        <line x1="32" y1="20" x2="32" y2="44" stroke="#fde047" stroke-width="1.4" opacity="0.85"/>
        <circle cx="32" cy="32" r="24" fill="none" stroke="#f59e0b" stroke-width="1.3" stroke-dasharray="6 3" opacity="0.85"/>
      `;
      break;
    case "solaris":
      details = `
        <g stroke="#fde047" stroke-width="2.2" stroke-linecap="round" opacity="0.95">
          <line x1="32" y1="4" x2="32" y2="12"/><line x1="32" y1="52" x2="32" y2="60"/>
          <line x1="4" y1="32" x2="12" y2="32"/><line x1="52" y1="32" x2="60" y2="32"/>
          <line x1="12" y1="12" x2="18" y2="18"/><line x1="46" y1="46" x2="52" y2="52"/>
          <line x1="52" y1="12" x2="46" y2="18"/><line x1="18" y1="46" x2="12" y2="52"/>
        </g>
        <circle cx="32" cy="32" r="21" fill="none" stroke="#fb923c" stroke-width="2.4" opacity="0.85"/>
      `;
      break;
  }

  const baseGlobe =
    biome === "bifurca"
      ? ""
      : `<circle cx="32" cy="32" r="18" fill="url(#g-${uid})" stroke="rgba(255,255,255,0.35)" stroke-width="1.2"/>`;

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 64 64" class="planet-svg ${conquered ? "conquered" : "hostile"}" aria-hidden="true">
      <defs>
        <radialGradient id="g-${uid}" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.85"/>
          <stop offset="42%" stop-color="${accent}" stop-opacity="0.95"/>
          <stop offset="100%" stop-color="#09090b" stop-opacity="1"/>
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="26" fill="none" stroke="${haloColor}" stroke-width="${conquered ? "2" : "1.2"}" ${haloDash}/>
      ${baseGlobe}
      ${details}
      ${conquered ? `<text x="52" y="15" font-size="11" fill="#ffffff" font-weight="900">★</text>` : ""}
    </svg>
  `;
}
