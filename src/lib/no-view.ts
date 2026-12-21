import { Toast, closeMainWindow, showHUD, showToast } from "@raycast/api";
import { command, errorMessage } from "./cli";

/** Run `omniwmctl command <words>` from a no-view command, with a HUD on success. */
export async function runNoView(words: string[], hud?: string): Promise<void> {
  try {
    await command(...words);
  } catch (e) {
    await showToast({ style: Toast.Style.Failure, title: "OmniWM command failed", message: errorMessage(e) });
    return;
  }
  if (hud) await showHUD(hud);
  else await closeMainWindow();
}
