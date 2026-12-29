import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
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

/**
 * Status icons that start a notification's title, in the colours of STATE_ICONS. macOS does not let
 * osascript change the notification's own icon.
 */
export const NOTIFICATION_ICONS = { "needs-input": "🟠", done: "✅" } as const;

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
import datetime, json, os, re, subprocess, sys, time

try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(0)

sid = data.get("session_id")
event = data.get("hook_event_name")
if not sid or not event:
    sys.exit(0)

notify = event in ("Notification", "Stop") and not data.get("stop_hook_active")

cwd = data.get("cwd") or ""
project = os.path.basename(cwd.rstrip("/"))
name = None
entrypoint = None
if notify:
    sessions = os.path.expanduser("~/.claude/sessions")
    try:
        for fn in os.listdir(sessions):
            if fn.endswith(".json"):
                try:
                    with open(os.path.join(sessions, fn)) as f:
                        s = json.load(f)
                    if s.get("sessionId") == sid:
                        name = s.get("name")
                        entrypoint = s.get("entrypoint")
                        break
                except Exception:
                    pass
    except Exception:
        pass


def run(args):
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=2).stdout
    except Exception:
        return ""


def idle_seconds():
    for line in run(["/usr/sbin/ioreg", "-c", "IOHIDSystem", "-d", "4"]).splitlines():
        if "HIDIdleTime" in line:
            try:
                return int(line.rsplit("=", 1)[1].strip()) / 1e9
            except Exception:
                return 0
    return 0


def host_app_pid():
    # First ancestor that is a macOS app's main executable (VS Code, a terminal...).
    parents = {}
    for line in run(["/bin/ps", "-axo", "pid=,ppid=,comm="]).splitlines():
        parts = line.split(None, 2)
        if len(parts) == 3:
            parents[int(parts[0])] = (int(parts[1]), parts[2])
    pid = os.getppid()
    for _ in range(40):
        if pid not in parents:
            return None
        ppid, comm = parents[pid]
        if ".app/Contents/MacOS/" in comm and "Helper" not in comm:
            return pid
        if ppid <= 1:
            return None
        pid = ppid
    return None


def watching():
    # True when the session's window is focused (and, in VS Code, its tab is the active one)
    # and the user is at the keyboard.
    if idle_seconds() > 60:
        return False
    cli = next((p for p in ("/opt/homebrew/bin/omniwmctl", "/usr/local/bin/omniwmctl",
                            "/Applications/OmniWM.app/Contents/MacOS/omniwmctl") if os.path.exists(p)), None)
    if not cli:
        return False
    try:
        win = json.loads(run([cli, "query", "focused-window", "--format", "json"]))["result"]["payload"]["window"]
    except Exception:
        return False
    if not win or win.get("pid") != host_app_pid():
        return False
    if entrypoint != "claude-vscode":
        return True
    # VS Code titles read "<active tab> — <folder>"; long tab titles end with an ellipsis.
    title = win.get("title") or ""
    tab, sep, root = title.rpartition(" — ")
    if not sep:
        tab, root = title, ""
    if root and root != project and ("/" + root + "/") not in (cwd + "/"):
        return False
    if not name:
        return True
    tab = tab.strip()
    if tab.endswith("…"):
        short = tab[:-1].rstrip()
        return len(short) >= 4 and name.startswith(short)
    return tab == name


def running_subagents():
    # Sub-agents of this session still at work: meta without "finished", not silent for an hour,
    # and no task notification for them in the transcript yet.
    transcript = data.get("transcript_path") or ""
    folder = os.path.join(transcript[:-6] if transcript.endswith(".jsonl") else transcript, "subagents")
    try:
        names = os.listdir(folder)
    except Exception:
        return 0
    now = time.time()
    pending = []
    for fn in names:
        if not fn.endswith(".meta.json"):
            continue
        meta_path = os.path.join(folder, fn)
        log_path = meta_path[: -len(".meta.json")] + ".jsonl"
        try:
            with open(meta_path) as f:
                meta = json.load(f)
        except Exception:
            continue
        if meta.get("finished"):
            continue
        last = 0
        for p in (meta_path, log_path):
            try:
                last = max(last, os.path.getmtime(p))
            except Exception:
                pass
        if now - last > 3600:
            continue
        pending.append(meta.get("toolUseId") or "")
    if not pending:
        return 0
    try:
        with open(transcript, "rb") as f:
            f.seek(0, 2)
            size = f.tell()
            f.seek(max(0, size - 4 * 1024 * 1024))
            tail = f.read().decode("utf-8", "ignore")
    except Exception:
        tail = ""
    return len([t for t in pending if not (t and ("<tool-use-id>%s</tool-use-id>" % t) in tail)])


SERVER_COMMAND = re.compile(
    r"\\b(?:(?:npm|pnpm|yarn|bun)(?: --?[\\w-]+(?:[ =][^\\s-]\\S*)?)*(?: run)? (?:dev|start|serve|preview|watch)\\b"
    r"|(?:vite|next|nuxt|astro|tauri|remix) dev\\b|http-server|http\\.server|cargo watch|docker compose up|storybook)"
)
SERVER_DESCRIPTION = re.compile(
    r"\\b(?:dev server|development server|start(?:s|ing)? the (?:app|server|dev)|serve the)\\b", re.I
)


def running_tasks():
    # Background commands and monitors of this session still running (mirrors runningTasks in
    # the extension): launched, no task notification with a status, not stopped, not expired; a
    # command runs while its output file is held open, a dev server only while it writes output
    # or was launched in the last 10 minutes.
    transcript = data.get("transcript_path") or ""
    try:
        with open(transcript, "rb") as f:
            f.seek(0, 2)
            size = f.tell()
            f.seek(max(0, size - 4 * 1024 * 1024))
            tail = f.read().decode("utf-8", "ignore")
    except Exception:
        return 0
    if "backgroundTaskId" not in tail and '"timeoutMs"' not in tail:
        return 0
    tasks = {}
    ended = set()
    servers = set()
    for line in tail.split("\\n"):
        if '"run_in_background":true' in line:
            try:
                entry = json.loads(line)
                for c in (entry.get("message") or {}).get("content") or []:
                    if not isinstance(c, dict) or c.get("type") != "tool_use":
                        continue
                    inp = c.get("input") or {}
                    if SERVER_COMMAND.search(str(inp.get("command") or "")) or SERVER_DESCRIPTION.search(
                        str(inp.get("description") or "")
                    ):
                        servers.add(c.get("id"))
            except Exception:
                pass
        stamps = re.findall(r'"timestamp":"([^"]+)"', line)
        at = 0
        if stamps:
            try:
                at = datetime.datetime.fromisoformat(stamps[-1].replace("Z", "+00:00")).timestamp()
            except Exception:
                pass
        m = re.search(r'"backgroundTaskId":"([\\w-]+)"(?:,"backgroundOutputPath":"([^"]+)")?', line)
        if m:
            use = re.search(r'"tool_use_id":"([\\w-]+)"', line)
            tasks[m.group(1)] = (at, m.group(2), None, bool(use and use.group(1) in servers))
        m = re.search(r'"taskId":"([\\w-]+)","timeoutMs":(\\d+),"persistent":(true|false)', line)
        if m and m.group(3) == "false":
            tasks[m.group(1)] = (at, None, at + int(m.group(2)) / 1000, False)
        for n in re.finditer(r"<task-id>([\\w-]+)</task-id>((?:(?!</task-notification>).)*)", line):
            if "<status>" in n.group(2) or "Monitor expired" in n.group(2):
                ended.add(n.group(1))
        for n in re.finditer(r"stopped task: ([\\w-]+)", line):
            ended.add(n.group(1))
    now = time.time()
    # A command's output file stays open by its shell until the command exits.
    pending = [t[1] for tid, t in tasks.items() if tid not in ended and t[1]]
    opened = None
    if pending:
        try:
            r = subprocess.run(["/usr/sbin/lsof", "-Fn", "--"] + pending, capture_output=True, text=True, timeout=3)
            if r.returncode in (0, 1):
                opened = set(l[1:] for l in r.stdout.splitlines() if l.startswith("n"))
        except Exception:
            pass
    count = 0
    for tid, (at, output, until, server) in tasks.items():
        if tid in ended:
            continue
        if until is not None:
            count += now < until
            continue
        alive = (output in opened) if (opened is not None and output) else None
        if alive is False:
            continue
        if alive and not server:
            count += 1
            continue
        written = 0
        if output:
            try:
                written = os.path.getmtime(output)
            except Exception:
                pass
        count += now - max(written, at) < 600
    return count


# The turn ended but sub-agents or background tasks it launched are still running: the session is
# not finished yet. Claude Code starts a new turn when they report back, and that turn's Stop notifies.
subagents = running_subagents() if event == "Stop" else 0
tasks = running_tasks() if event == "Stop" else 0
if subagents or tasks:
    notify = False

focused = notify and watching()

base = os.path.expanduser("~/.config/onlywm/agents")
os.makedirs(base, exist_ok=True)
record = {"event": event, "at": int(time.time() * 1000), "message": data.get("message")}
if focused:
    record["focused"] = True
if subagents:
    record["subagents"] = subagents
if tasks:
    record["tasks"] = tasks
tmp = os.path.join(base, sid + ".tmp")
with open(tmp, "w") as f:
    json.dump(record, f)
os.replace(tmp, os.path.join(base, sid + ".json"))

if not notify or focused:
    sys.exit(0)

def q(s):
    return '"' + str(s).replace("\\\\", "\\\\\\\\").replace('"', '\\\\"') + '"'

title = name or project or "Claude Code"
subtitle = project if name and project else ""
if event == "Notification":
    text = data.get("message") or "Needs your input"
    sound = "Glass"
    icon = "${NOTIFICATION_ICONS["needs-input"]}"
else:
    text = "Finished"
    sound = "Tink"
    icon = "${NOTIFICATION_ICONS.done}"
script = "display notification %s with title %s subtitle %s sound name %s" % (q(text), q(icon + " " + title), q(subtitle), q(sound))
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
    if (!ok) return false;
    const current = await readFile(SCRIPT_PATH, "utf8").catch(() => undefined);
    if (current === undefined) return false;
    // Keep the installed script in step with this version of the extension.
    if (current !== SCRIPT) await writeFile(SCRIPT_PATH, SCRIPT, { mode: 0o755 });
    return true;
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
