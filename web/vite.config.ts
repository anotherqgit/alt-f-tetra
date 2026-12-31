import { defineConfig } from "vite";
import path from "node:path";

export default defineConfig({
  base: "./",
  server: {
    fs: {
      allow: [path.resolve(__dirname, "..")],
    },
  },
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/data/") || id.includes("\\data\\") || id.includes("/rulesets/") || id.includes("\\rulesets\\")) {
            return "data-manifests";
          }
          if (id.includes("campaignData") || id.includes("galaxy3d") || id.includes("planetGraphics") || id.includes("tower")) {
            return "campaign-tower";
          }
          if (
            id.includes("botEngine") ||
            id.includes("botFrontier") ||
            id.includes("botCoach") ||
            id.includes("xgboost") ||
            id.includes("bot.ts") ||
            id.includes("replay") ||
            id.includes("ttrmParser")
          ) {
            return "analysis-ai";
          }
          if (id.includes("puzzles") || id.includes("reversePuzzleEngine") || id.includes("openers") || id.includes("fumen")) {
            return "puzzles-openers";
          }
          if (id.includes("multiplayer") || id.includes("binaryProto") || id.includes("rulesetStudio")) {
            return "multiplayer-studio";
          }
          return undefined;
        },
      },
    },
  },
});
