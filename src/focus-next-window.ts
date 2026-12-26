import { Toast, closeMainWindow, showHUD, showToast } from "@raycast/api";
import { errorMessage, windowAction } from "./lib/cli";
import { recordCyclePress } from "./lib/cycle";
import { nextWindowInWorkspace } from "./lib/workspace-windows";

/** Focus the next window of the current workspace in screen order, wrapping around. */
export default async function Command() {
  try {
    const { next, current, workspace } = await nextWindowInWorkspace();
    if (!next || !current) {
      await showHUD("No other window in this workspace");
      return;
    }
    await windowAction("focus", next.id);
    if (workspace) await recordCyclePress(workspace.rawName, current.id, next.id);
    await closeMainWindow();
  } catch (e) {
    await showToast({ style: Toast.Style.Failure, title: "Could not switch window", message: errorMessage(e) });
  }
}
