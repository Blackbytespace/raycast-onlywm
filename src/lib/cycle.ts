import { LocalStorage } from "@raycast/api";

/**
 * Focus Next Window presses less than CYCLE_TIMEOUT_MS apart form one cycle. The cycle remembers
 * the window it started from, so Focus Previous Window returns there instead of to a window the
 * cycle only passed through. A window becomes the "active" one once you stay on it longer.
 */
export const CYCLE_TIMEOUT_MS = 1000;

const KEY = "window-cycle";

export interface Cycle {
  workspace: string;
  /** Window focused when the cycle started: the one Focus Previous Window returns to. */
  origin: string;
  /** Window the cycle last focused. */
  last: string;
  /** Time of the last press, in ms. */
  at: number;
}

export async function loadCycle(): Promise<Cycle | undefined> {
  const raw = await LocalStorage.getItem<string>(KEY);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as Cycle;
  } catch {
    return undefined;
  }
}

export async function saveCycle(c: Cycle): Promise<void> {
  await LocalStorage.setItem(KEY, JSON.stringify(c));
}

export async function clearCycle(): Promise<void> {
  await LocalStorage.removeItem(KEY);
}

/** Record a Focus Next Window press that moved focus from `from` to `to`. */
export async function recordCyclePress(workspace: string, from: string, to: string): Promise<void> {
  const now = Date.now();
  const prev = await loadCycle();
  const continues = prev && prev.workspace === workspace && prev.last === from && now - prev.at < CYCLE_TIMEOUT_MS;
  await saveCycle({ workspace, origin: continues ? prev.origin : from, last: to, at: now });
}
