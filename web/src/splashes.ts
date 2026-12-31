import splashesData from "../../data/splashes.json";

/**
 * Curated Title Screen Splash Texts loaded from `data/splashes.json`.
 */
export const TITLE_SPLASHES: string[] = splashesData.splashes;

export function pickRandomSplash(): string {
  return TITLE_SPLASHES[Math.floor(Math.random() * TITLE_SPLASHES.length)] ?? "Place ALL the blocks!";
}
