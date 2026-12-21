import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Toast, showToast } from "@raycast/api";
import { RuntimeWorkspace, listWorkspaces } from "./cli";

const exec = promisify(execFile);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function restartOmniWM(): Promise<void> {
  const toast = await showToast({ style: Toast.Style.Animated, title: "Restarting OmniWM…" });
  try {
    await exec("/usr/bin/osascript", ["-e", 'quit app "OmniWM"']);
    // Wait for the process to exit before relaunching.
    for (let i = 0; i < 20; i++) {
      try {
        await exec("/usr/bin/pgrep", ["-x", "OmniWM"]);
        await sleep(250);
      } catch {
        break;
      }
    }
    await exec("/usr/bin/open", ["-a", "OmniWM"]);
    toast.style = Toast.Style.Success;
    toast.title = "OmniWM restarted";
  } catch (e) {
    toast.style = Toast.Style.Failure;
    toast.title = "Could not restart OmniWM";
    toast.message = e instanceof Error ? e.message : String(e);
  }
}

/**
 * Poll the running OmniWM until `applied` returns true (or ~2s pass).
 * Shows a success toast, or a toast offering to restart OmniWM.
 */
export async function verifyApplied(
  title: string,
  applied: (workspaces: RuntimeWorkspace[]) => boolean,
  onRestarted?: () => void,
): Promise<boolean> {
  for (let i = 0; i < 8; i++) {
    try {
      if (applied(await listWorkspaces())) {
        await showToast({ style: Toast.Style.Success, title });
        return true;
      }
    } catch {
      // OmniWM may be reloading; keep polling.
    }
    await sleep(250);
  }
  await showToast({
    style: Toast.Style.Success,
    title,
    message: "Saved to settings.luau, but OmniWM has not applied it yet.",
    primaryAction: {
      title: "Restart OmniWM",
      onAction: async (toast) => {
        await toast.hide();
        await restartOmniWM();
        onRestarted?.();
      },
    },
  });
  return false;
}
