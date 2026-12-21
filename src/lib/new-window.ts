import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { closeMainWindow, popToRoot, showHUD } from "@raycast/api";
import { runAppleScript } from "@raycast/utils";
import { RuntimeWindow, focusWorkspace, listWindows, listWorkspaces, windowAction } from "./cli";

const exec = promisify(execFile);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface AppTarget {
  bundleId: string;
  name: string;
  running: boolean;
}

export interface NewWindowResult {
  window?: RuntimeWindow;
  moved: boolean;
}

/** Apps whose AppleScript dictionary can make a window without being activated. */
const CHROMIUM = new Set([
  "com.google.Chrome",
  "com.google.Chrome.beta",
  "com.google.Chrome.dev",
  "com.google.Chrome.canary",
  "com.brave.Browser",
  "com.microsoft.edgemac",
  "com.vivaldi.Vivaldi",
  "org.chromium.Chromium",
  "company.thebrowser.Browser",
]);

function asString(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

async function scriptedNewWindow(bundleId: string): Promise<boolean> {
  const app = `application id ${asString(bundleId)}`;
  let script: string | undefined;
  if (CHROMIUM.has(bundleId)) script = `tell ${app} to make new window`;
  else if (bundleId === "com.apple.Safari") script = `tell ${app} to make new document`;
  else if (bundleId === "com.apple.finder") script = `tell ${app} to make new Finder window`;
  if (!script) return false;
  await runAppleScript(`${script}\ntell ${app} to activate`);
  return true;
}

/** Activate the app, then click its "New Window" menu item, falling back to ⌘N. */
async function menuNewWindow(target: AppTarget): Promise<"menu" | "keystroke"> {
  const result = await runAppleScript(
    `
tell application id ${asString(target.bundleId)} to activate
delay 0.3
tell application "System Events"
  set proc to first application process whose bundle identifier is ${asString(target.bundleId)}
  set frontmost of proc to true
  repeat with mb in (menu bar items of menu bar 1 of proc)
    try
      repeat with mi in (menu items of menu 1 of mb)
        set t to name of mi
        if t is not missing value then
          if t starts with "New Window" or (t starts with "New " and t ends with " Window") then
            if enabled of mi then
              click mi
              return "menu"
            end if
          end if
        end if
      end repeat
    end try
  end repeat
  keystroke "n" using {command down}
  return "keystroke"
end tell`,
    { timeout: 10_000 },
  );
  return result.trim() === "menu" ? "menu" : "keystroke";
}

async function launch(bundleId: string): Promise<void> {
  await exec("/usr/bin/open", ["-b", bundleId]);
}

async function waitForNewWindow(bundleId: string, before: Set<string>, ms: number): Promise<RuntimeWindow | undefined> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    await sleep(150);
    const fresh = (await listWindows().catch(() => [])).filter((w) => w.app.bundleId === bundleId && !before.has(w.id));
    if (fresh.length) return fresh.sort((a, b) => (a.focusRank ?? 99) - (b.focusRank ?? 99))[0];
  }
  return undefined;
}

/**
 * Open a new window of an app and keep it on the workspace that was current when this was called.
 * Throws if no new window shows up.
 */
export async function openNewWindow(
  target: AppTarget,
  opts: { keepInCurrentWorkspace?: boolean } = {},
): Promise<NewWindowResult> {
  const keep = opts.keepInCurrentWorkspace ?? true;
  const [workspaces, windows] = await Promise.all([listWorkspaces(), listWindows()]);
  const home = (workspaces.find((w) => w.isCurrent) ?? workspaces.find((w) => w.isFocused))?.rawName;
  const before = new Set(windows.filter((w) => w.app.bundleId === target.bundleId).map((w) => w.id));

  let win: RuntimeWindow | undefined;
  if (!target.running) {
    await launch(target.bundleId);
    win = await waitForNewWindow(target.bundleId, before, 8000);
  } else if (await scriptedNewWindow(target.bundleId).catch(() => false)) {
    win = await waitForNewWindow(target.bundleId, before, 4000);
  }
  if (!win && target.running) {
    await menuNewWindow(target);
    win = await waitForNewWindow(target.bundleId, before, 4000);
  }
  if (!win && target.running && before.size === 0) {
    // Apps like Slack reopen their main window when launched again.
    await launch(target.bundleId);
    win = await waitForNewWindow(target.bundleId, before, 4000);
  }
  if (!win) throw new Error(`${target.name} didn't open a new window`);

  let moved = false;
  if (keep && home) {
    if (win.workspace?.rawName !== home) {
      await windowAction("move-to-workspace", win.id, home);
      moved = true;
    }
    await focusWorkspace(home).catch(() => undefined);
    await windowAction("focus", win.id).catch(() => undefined);
  }
  return { window: win, moved };
}

/** Turn AppleScript permission errors into something actionable. */
export function explainError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/-1743|not authorized to send Apple events/i.test(msg)) {
    return "Raycast isn't allowed to control this app. Allow it in System Settings → Privacy & Security → Automation.";
  }
  if (/-1719|-25211|assistive access|not allowed assistive/i.test(msg)) {
    return "Raycast needs Accessibility access. Allow it in System Settings → Privacy & Security → Accessibility.";
  }
  return msg;
}

/** Close Raycast first so the app ends up in front, then create the window. */
export async function createWindow(app: AppTarget, keep = true): Promise<void> {
  await closeMainWindow({ clearRootSearch: true });
  try {
    const { moved } = await openNewWindow(app, { keepInCurrentWorkspace: keep });
    await showHUD(app.running ? `New ${app.name} window${moved ? " moved here" : ""}` : `Opened ${app.name}`);
  } catch (e) {
    await showHUD(`⚠️ ${explainError(e)}`);
  }
  await popToRoot();
}
