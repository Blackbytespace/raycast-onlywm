import { copyFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/**
 * Claude Code hooks that report "needs input" and "finished" instantly.
 * The hook script lives in ~/.config/onlywm so the hooks keep a stable path; it writes the last
 * event of each session to ~/.config/onlywm/agents/<session>.json and shows a macOS notification.
 */

export const CLAUDE_SETTINGS = join(homedir(), ".claude", "settings.json");
const SCRIPT_PATH = join(homedir(), ".config", "onlywm", "agent-hook.py");
/** Marker used to recognise our hook entries in settings.json. */
const MARKER = "onlywm/agent-hook.py";
const COMMAND = `/bin/sh -c '/usr/bin/python3 "$HOME/.config/${MARKER}" 2>/dev/null || true'`;

/** Hook events we register, with their matcher. */
const EVENTS: Record<string, string | undefined> = {
  Notification: "permission_prompt|elicitation_dialog",
  Stop: undefined,
  UserPromptSubmit: undefined,
  // Clears "needs input" once a permission was granted and the tool ran.
  PostToolUse: undefined,
};

const SCRIPT = `#!/usr/bin/python3
# OnlyWM agent hook, installed by the OnlyWM Raycast extension.
# Records the last Claude Code hook event per session and notifies when a session needs you or finished.
import json, os, subprocess, sys, time

try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(0)

sid = data.get("session_id")
event = data.get("hook_event_name")
if not sid or not event:
    sys.exit(0)

base = os.path.expanduser("~/.config/onlywm/agents")
os.makedirs(base, exist_ok=True)
record = {"event": event, "at": int(time.time() * 1000), "message": data.get("message")}
tmp = os.path.join(base, sid + ".tmp")
with open(tmp, "w") as f:
    json.dump(record, f)
os.replace(tmp, os.path.join(base, sid + ".json"))

if event not in ("Notification", "Stop") or data.get("stop_hook_active"):
    sys.exit(0)

cwd = data.get("cwd") or ""
project = os.path.basename(cwd.rstrip("/"))
name = None
sessions = os.path.expanduser("~/.claude/sessions")
try:
    for fn in os.listdir(sessions):
        if fn.endswith(".json"):
            try:
                with open(os.path.join(sessions, fn)) as f:
                    s = json.load(f)
                if s.get("sessionId") == sid:
                    name = s.get("name")
                    break
            except Exception:
                pass
except Exception:
    pass

def q(s):
    return '"' + str(s).replace("\\\\", "\\\\\\\\").replace('"', '\\\\"') + '"'

title = name or project or "Claude Code"
subtitle = project if name and project else ""
if event == "Notification":
    text = data.get("message") or "Needs your input"
    sound = "Glass"
else:
    text = "Finished"
    sound = "Tink"
script = "display notification %s with title %s subtitle %s sound name %s" % (q(text), q(title), q(subtitle), q(sound))
subprocess.Popen(["/usr/bin/osascript", "-e", script], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
`;

interface HookCommand {
  type: string;
  command: string;
  timeout?: number;
}
interface HookGroup {
  matcher?: string;
  hooks: HookCommand[];
}
type Settings = { hooks?: Record<string, HookGroup[]> } & Record<string, unknown>;

async function readSettings(path: string): Promise<{ text: string; settings: Settings }> {
  const text = await readFile(path, "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return "";
    throw e;
  });
  if (!text.trim()) return { text, settings: {} };
  try {
    return { text, settings: JSON.parse(text) as Settings };
  } catch {
    throw new Error(`${path} is not valid JSON; fix it before installing hooks.`);
  }
}

async function writeSettings(path: string, original: string, settings: Settings): Promise<void> {
  const current = await readFile(path, "utf8").catch(() => "");
  if (current !== original) throw new Error("settings.json changed while it was being updated. Try again.");
  if (original) await copyFile(path, `${path}.bak`);
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.onlywm-tmp`;
  await writeFile(tmp, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
  await rename(tmp, path);
}

function isOurs(h: HookCommand): boolean {
  return typeof h.command === "string" && h.command.includes(MARKER);
}

/** Remove our entries from a settings object (in place). */
function strip(settings: Settings): void {
  const hooks = settings.hooks;
  if (!hooks) return;
  for (const event of Object.keys(hooks)) {
    const groups = (hooks[event] ?? [])
      .map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !isOurs(h)) }))
      .filter((g) => g.hooks.length > 0);
    if (groups.length) hooks[event] = groups;
    else delete hooks[event];
  }
  if (Object.keys(hooks).length === 0) delete settings.hooks;
}

export async function hooksInstalled(path = CLAUDE_SETTINGS): Promise<boolean> {
  try {
    const { settings } = await readSettings(path);
    const ok = Object.keys(EVENTS).every((e) => settings.hooks?.[e]?.some((g) => g.hooks?.some(isOurs)));
    return ok && !!(await stat(SCRIPT_PATH).catch(() => undefined));
  } catch {
    return false;
  }
}

export async function installHooks(path = CLAUDE_SETTINGS): Promise<void> {
  await mkdir(dirname(SCRIPT_PATH), { recursive: true });
  await writeFile(SCRIPT_PATH, SCRIPT, { mode: 0o755 });
  const { text, settings } = await readSettings(path);
  strip(settings);
  settings.hooks ??= {};
  for (const [event, matcher] of Object.entries(EVENTS)) {
    const group: HookGroup = { hooks: [{ type: "command", command: COMMAND, timeout: 5 }] };
    if (matcher) group.matcher = matcher;
    settings.hooks[event] = [...(settings.hooks[event] ?? []), group];
  }
  await writeSettings(path, text, settings);
}

export async function uninstallHooks(path = CLAUDE_SETTINGS): Promise<void> {
  const { text, settings } = await readSettings(path);
  strip(settings);
  await writeSettings(path, text, settings);
}
