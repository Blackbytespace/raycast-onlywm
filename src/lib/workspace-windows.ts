import { RuntimeWindow, RuntimeWorkspace, listWindows, listWorkspaces } from "./cli";

/**
 * Windows of the current workspace, ignoring Raycast and hidden scratchpad windows.
 * They come most recently used first, with the focused window (if any) first: it is the current window.
 *
 * OmniWM counts Raycast's own window as focused while Raycast is open, which is why Raycast
 * windows are ignored and the most recently used remaining window is treated as the current one.
 */
export async function currentWorkspaceWindows(): Promise<{
  windows: RuntimeWindow[];
  workspaces: RuntimeWorkspace[];
  current?: RuntimeWorkspace;
}> {
  const [windows, workspaces] = await Promise.all([listWindows(), listWorkspaces()]);
  const current = workspaces.find((w) => w.isCurrent) ?? workspaces.find((w) => w.isFocused);
  const here = windows.filter(
    (w) =>
      current &&
      w.workspace?.rawName === current.rawName &&
      !w.app.bundleId?.startsWith("com.raycast.") &&
      !(w.isScratchpad && !w.isVisible),
  );
  here.sort((a, b) => (a.focusRank ?? 1e6) - (b.focusRank ?? 1e6));
  // The focus history can lag behind the real focus: if a (non-Raycast) window is focused, it is the current one.
  const focused = here.findIndex((w) => w.isFocused);
  if (focused > 0) here.unshift(...here.splice(focused, 1));
  return { windows: here, workspaces, current };
}

/**
 * Windows of the current workspace, ordered for switching: the window used before the
 * current one first, then older ones, and the current window last.
 */
export async function workspaceWindowsForSwitching() {
  const result = await currentWorkspaceWindows();
  const list = result.windows;
  if (list.length > 1) list.push(list.shift()!);
  return result;
}

/**
 * The window after the current one in screen order (tiled windows left to right, then top to
 * bottom, then floating windows), wrapping around. Undefined if there is no other window.
 */
export async function nextWindowInWorkspace(): Promise<{
  next?: RuntimeWindow;
  current?: RuntimeWindow;
  workspace?: RuntimeWorkspace;
}> {
  const { windows, current: workspace } = await currentWorkspaceWindows();
  if (windows.length < 2) return { current: windows[0], workspace };
  const current = windows[0];
  const pos = (w: RuntimeWindow) => [w.mode === "floating" ? 1 : 0, w.frame?.x ?? 0, w.frame?.y ?? 0];
  const ordered = [...windows].sort((a, b) => {
    const pa = pos(a);
    const pb = pos(b);
    for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return { next: ordered[(ordered.indexOf(current) + 1) % ordered.length], current, workspace };
}
