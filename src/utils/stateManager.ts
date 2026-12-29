import fs from "node:fs";
import path from "node:path";
import { BotState } from "../types.js";
import { getNYDateStr } from "./time.js";

const STATE_FILE = path.resolve(process.cwd(), "state.json");

export function loadState(): BotState {
  const todayNY = getNYDateStr();
  const emptyState: BotState = {
    tradingDateNY: todayNY,
    tradesToday: {},
    activePositions: {},
  };

  if (!fs.existsSync(STATE_FILE)) {
    saveState(emptyState);
    return emptyState;
  }

  try {
    const raw = fs.readFileSync(STATE_FILE, "utf-8");
    const parsed = JSON.parse(raw) as BotState;
    if (parsed.tradingDateNY !== todayNY) {
      saveState(emptyState);
      return emptyState;
    }
    return parsed;
  } catch {
    saveState(emptyState);
    return emptyState;
  }
}

export function saveState(state: BotState): void {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf-8");
}
