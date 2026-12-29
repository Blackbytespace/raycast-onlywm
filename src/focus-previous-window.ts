import { Toast, closeMainWindow, showHUD, showToast } from "@raycast/api";
import { errorMessage, windowAction } from "./lib/cli";
import { clearCycle, loadCycle } from "./lib/cycle";
import { currentWorkspaceWindows } from "./lib/workspace-windows";

/**
 * Switch to the window used before the current one, in the current workspace. Run it again to switch back.
 * Scratchpad windows are never a target: from one, it goes to the last regular window used.
 * After cycling with Focus Next Window, it returns to the window the cycle started from.
 */
export default async function Command() {
  try {
    const [{ windows, current: workspace }, cycle] = await Promise.all([currentWorkspaceWindows(), loadCycle()]);
    const current = windows[0];
    const candidates = windows.filter((w) => w !== current && !w.isScratchpad);
    let target = candidates[0];
    if (cycle && workspace && current && cycle.workspace === workspace.rawName && cycle.last === current.id) {
      target = candidates.find((w) => w.id === cycle.origin) ?? target;
    }
    await clearCycle();
    if (!target) {
      await showHUD("No other window in this workspace");
      return;
    }
    await windowAction("focus", target.id);
    await closeMainWindow();
  } catch (e) {
    await showToast({ style: Toast.Style.Failure, title: "Could not switch window", message: errorMessage(e) });
  }
}
