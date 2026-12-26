import { Toast, closeMainWindow, showHUD, showToast } from "@raycast/api";
import { errorMessage, windowAction } from "./lib/cli";
import { clearCycle, loadCycle } from "./lib/cycle";
import { currentWorkspaceWindows } from "./lib/workspace-windows";

/**
 * Switch to the window used before the current one, in the current workspace. Run it again to switch back.
 * After cycling with Focus Next Window, it returns to the window the cycle started from.
 */
export default async function Command() {
  try {
    const [{ windows, current: workspace }, cycle] = await Promise.all([currentWorkspaceWindows(), loadCycle()]);
    const current = windows[0];
    let target = windows[1];
    if (cycle && workspace && current && cycle.workspace === workspace.rawName && cycle.last === current.id) {
      target = windows.find((w) => w.id === cycle.origin && w.id !== current.id) ?? target;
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
