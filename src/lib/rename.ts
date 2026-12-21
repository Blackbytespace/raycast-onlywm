import { renameWorkspace } from "./cli";
import { readConfig, updateWorkspace } from "./config";

export interface RenameTarget {
  /** Internal (raw) workspace name. */
  name: string;
  /** Whether the workspace is live in OmniWM. */
  live: boolean;
  /** Id of the matching entry in settings.luau, if any. */
  configId?: string;
}

/**
 * Rename a workspace's display name: live through the CLI, and saved in settings.luau.
 * An empty label clears the display name, so the internal name is shown.
 * Returns the label OmniWM will show and whether the live rename went through.
 */
export async function renameDisplayName(t: RenameTarget, label: string): Promise<{ shown: string; live: boolean }> {
  const clean = label.trim();
  const shown = clean || t.name;
  let live = false;
  if (t.live) {
    await renameWorkspace(t.name, shown);
    live = true;
  }
  if (t.configId) {
    const fresh = (await readConfig()).workspaces.find((w) => w.id === t.configId);
    if (fresh && (fresh.displayName ?? "") !== clean) {
      await updateWorkspace(fresh.id, { displayName: clean });
    }
  }
  return { shown, live };
}
