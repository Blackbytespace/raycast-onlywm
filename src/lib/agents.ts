import { LocalStorage, getPreferenceValues } from "@raycast/api";
import { execFile } from "node:child_process";
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { TaskEstimate, estimateTasks } from "./estimate";
import { RuntimeWindow, WorkspaceRef, focusWorkspace, focusedWindow, listWindows, windowAction } from "./cli";

const exec = promisify(execFile);

export type AgentState = "needs-input" | "done" | "working" | "idle" | "stale" | "running";

export interface Agent {
  /** Claude session id, or `<kind>-<pid>` for other agents. */
  id: string;
  kind: string;
  /** Human label of the agent kind ("Claude Code", "Codex"…). */
  kindLabel: string;
  name: string;
  cwd: string;
  project: string;
  state: AgentState;
  /** When the agent entered its state, in ms (undefined if unknown). */
  stateSince?: number;
  /** What the agent asks for, when it needs input. */
  message?: string;
  pid: number;
  /** Claude only: how the session was started (claude-vscode, cli…). */
  entrypoint?: string;
  /** Claude only: tokens in the current context (from the last turn's usage). */
  contextTokens?: number;
  /** Estimated time left of its running task (Claude agents that are working). */
  estimate?: TaskEstimate;
  /** For Claude in VS Code: whether its tab is open in a VS Code window (undefined when unknown). */
  tabOpen?: boolean;
  hostApp?: { pid: number; bundleId?: string; name?: string };
  window?: RuntimeWindow;
  workspace?: WorkspaceRef;
}

export const STATE_ORDER: AgentState[] = ["needs-input", "done", "working", "running", "idle", "stale"];

export const STATE_TITLES: Record<AgentState, string> = {
  "needs-input": "Needs You",
  done: "Finished",
  working: "Working",
  running: "Running",
  idle: "Idle",
  stale: "Stale",
};

/** Idle agents older than this many ms are "stale" (preference, default 6 h). */
export type ContextLevel = "small" | "medium" | "big";

function prefNumber(raw: unknown, fallback: number): number {
  const n = Number(String(raw ?? "").replace(/[\s_,']/g, ""));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function contextLevel(tokens: number): ContextLevel {
  const prefs = getPreferenceValues<Preferences>();
  const big = prefNumber(prefs.contextBigAt, 280_000);
  const medium = Math.min(prefNumber(prefs.contextMediumAt, 150_000), big);
  return tokens >= big ? "big" : tokens >= medium ? "medium" : "small";
}

export function staleAfterMs(): number {
  const raw = getPreferenceValues<Preferences>().staleAfterHours;
  const hours = Number(String(raw ?? "").replace(",", "."));
  return (Number.isFinite(hours) && hours > 0 ? hours : 6) * 3600_000;
}

export const CLAUDE_SESSIONS_DIR = join(homedir(), ".claude", "sessions");
export const AGENT_EVENTS_DIR = join(homedir(), ".config", "onlywm", "agents");

/** Other agent CLIs, detected by executable (or node script) name. */
const OTHER_AGENTS: Record<string, string> = {
  codex: "Codex",
  pi: "pi",
  opencode: "OpenCode",
  gemini: "Gemini CLI",
  aider: "Aider",
  "cursor-agent": "Cursor Agent",
  crush: "Crush",
  goose: "Goose",
  amp: "Amp",
};

interface ClaudeSessionFile {
  pid: number;
  sessionId: string;
  cwd: string;
  name?: string;
  entrypoint?: string;
  status?: string;
  statusUpdatedAt?: number;
  promptedAt?: number;
  startedAt?: number;
}

/** Last hook event for a Claude session, written by the OnlyWM hook script. */
export interface AgentEvent {
  event: string;
  at: number;
  message?: string;
  /** Set by the hook when the user was looking at the session as the event happened. */
  focused?: boolean;
}

interface Proc {
  pid: number;
  ppid: number;
  args: string;
}

// ---------- "seen" tracking ----------

const SEEN_KEY = "agent-seen";
const SEEN_SINCE_KEY = "agent-seen-since";

async function loadSeen(): Promise<{ map: Record<string, number>; since: number }> {
  const [raw, sinceRaw] = await Promise.all([
    LocalStorage.getItem<string>(SEEN_KEY),
    LocalStorage.getItem<number>(SEEN_SINCE_KEY),
  ]);
  let since = typeof sinceRaw === "number" ? sinceRaw : 0;
  if (!since) {
    // First run: everything that finished before now counts as already seen.
    since = Date.now();
    await LocalStorage.setItem(SEEN_SINCE_KEY, since);
  }
  let map: Record<string, number> = {};
  try {
    map = raw ? JSON.parse(raw) : {};
  } catch {
    map = {};
  }
  return { map, since };
}

export async function markSeen(id: string): Promise<void> {
  const { map } = await loadSeen();
  map[id] = Date.now();
  await LocalStorage.setItem(SEEN_KEY, JSON.stringify(map));
}

// ---------- collection ----------

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return undefined;
  }
}

// ---------- open VS Code tabs ----------

const VSCODE_STORAGE = join(homedir(), "Library", "Application Support", "Code", "User", "workspaceStorage");

/** VS Code's per-folder storage: folder path → its state database (the most recently written one). */
async function vscodeStateDbs(): Promise<Map<string, string>> {
  const dirs = await readdir(VSCODE_STORAGE).catch(() => [] as string[]);
  const found = new Map<string, { db: string; mtime: number }>();
  await Promise.all(
    dirs.map(async (d) => {
      const ws = await readJson<{ folder?: string }>(join(VSCODE_STORAGE, d, "workspace.json"));
      if (!ws?.folder?.startsWith("file://")) return;
      const folder = decodeURIComponent(ws.folder.slice("file://".length)).replace(/\/+$/, "");
      const db = join(VSCODE_STORAGE, d, "state.vscdb");
      const st = await stat(db).catch(() => undefined);
      if (!st) return;
      const prev = found.get(folder);
      if (!prev || st.mtimeMs > prev.mtime) found.set(folder, { db, mtime: st.mtimeMs });
    }),
  );
  return new Map([...found].map(([folder, v]) => [folder, v.db]));
}

/** Session ids of the Claude tabs open in a VS Code window, from its saved state (undefined if unreadable). */
async function openClaudeTabs(db: string): Promise<Set<string> | undefined> {
  try {
    const { stdout } = await exec("/usr/bin/sqlite3", [
      "-readonly",
      "-json",
      db,
      "select key, value from ItemTable where key in ('Anthropic.claude-code', 'memento/workbench.parts.editor')",
    ]);
    const ids = new Set<string>();
    for (const row of JSON.parse(stdout || "[]") as { key: string; value: string }[]) {
      const value = JSON.parse(row.value);
      if (row.key === "Anthropic.claude-code") {
        // The extension's own list of its tabs.
        for (const t of value?.panelTabSessions ?? []) if (t?.sessionId) ids.add(t.sessionId);
      } else {
        // VS Code's saved editors: Claude tabs are webviews whose state holds the session id.
        const walk = (o: unknown): void => {
          if (Array.isArray(o)) return o.forEach(walk);
          if (!o || typeof o !== "object") return;
          const rec = o as Record<string, unknown>;
          if (rec.id === "workbench.editors.webviewInput" && typeof rec.value === "string") {
            try {
              const input = JSON.parse(rec.value);
              if (String(input.viewType).includes("claude") && input.state?.sessionID) ids.add(input.state.sessionID);
            } catch {
              // not ours
            }
          }
          Object.values(rec).forEach(walk);
        };
        walk(value);
      }
    }
    return ids;
  } catch {
    return undefined;
  }
}

/** Mark each Claude-in-VS Code agent with whether its tab is open, by the VS Code window of its folder. */
async function markOpenTabs(agents: Agent[]): Promise<void> {
  const vscode = agents.filter((a) => a.kind === "claude" && a.entrypoint === "claude-vscode");
  if (!vscode.length) return;
  const dbs = await vscodeStateDbs();
  const tabs = new Map<string, Promise<Set<string> | undefined>>();
  await Promise.all(
    vscode.map(async (a) => {
      // The window's folder is the session's folder or the closest one above it.
      let folder: string | undefined;
      for (const f of dbs.keys()) {
        if ((a.cwd === f || a.cwd.startsWith(`${f}/`)) && (!folder || f.length > folder.length)) folder = f;
      }
      if (!folder) return;
      const db = dbs.get(folder)!;
      if (!tabs.has(db)) tabs.set(db, openClaudeTabs(db));
      const open = await tabs.get(db);
      if (open) a.tabOpen = open.has(a.id);
    }),
  );
}

/** A sub-agent that has written nothing for this long is taken as dead, not running. */
const SUBAGENT_SILENT_MS = 60 * 60_000;

/**
 * Descriptions of the sub-agents of a Claude session that are still running. Each has a
 * <session>/subagents/agent-*.meta.json, which gets "finished": true when it is done. A sub-agent
 * that was killed or lost never gets it, so it also counts as done once the session's transcript
 * holds the task notification for it (same tool-use id), or once it has been silent too long.
 */
async function runningSubagents(transcript: string): Promise<string[]> {
  const dir = join(transcript.replace(/\.jsonl$/, ""), "subagents");
  const files = await readdir(dir).catch(() => [] as string[]);
  const candidates = (
    await Promise.all(
      files
        .filter((f) => f.endsWith(".meta.json"))
        .map(async (f) => {
          const metaPath = join(dir, f);
          const logPath = metaPath.replace(/\.meta\.json$/, ".jsonl");
          const [meta, metaStat, logStat] = await Promise.all([
            readJson<{ finished?: boolean; description?: string; agentType?: string; toolUseId?: string }>(metaPath),
            stat(metaPath).catch(() => undefined),
            stat(logPath).catch(() => undefined),
          ]);
          if (!meta || meta.finished) return undefined;
          const last = Math.max(metaStat?.mtimeMs ?? 0, logStat?.mtimeMs ?? 0);
          if (Date.now() - last > SUBAGENT_SILENT_MS) return undefined;
          return meta;
        }),
    )
  ).filter((m) => !!m);
  if (!candidates.length) return [];
  // Task notifications are recent, so the transcript's tail is enough.
  const tail = await readTail(transcript, 4 * 1024 * 1024).catch(() => "");
  return candidates
    .filter((m) => !(m.toolUseId && tail.includes(`<tool-use-id>${m.toolUseId}</tool-use-id>`)))
    .map((m) => m.description || m.agentType || "sub-agent");
}

/** A dev server with no output for this long, launched longer ago than this, is not counted. */
const TASK_QUIET_MS = 10 * 60_000;

/** Commands that start something meant to stay up (a dev server, a watcher), not work that ends. */
const SERVER_COMMAND =
  /\b(?:(?:npm|pnpm|yarn|bun)(?: --?[\w-]+(?:[ =][^\s-]\S*)?)*(?: run)? (?:dev|start|serve|preview|watch)\b|(?:vite|next|nuxt|astro|tauri|remix) dev\b|http-server|http\.server|cargo watch|docker compose up|storybook)/;
const SERVER_DESCRIPTION = /\b(?:dev server|development server|start(?:s|ing)? the (?:app|server|dev)|serve the)\b/i;

/** The paths among these that some process holds open, or undefined if lsof failed. */
async function openFiles(paths: string[]): Promise<Set<string> | undefined> {
  if (!paths.length) return new Set();
  // lsof exits 1 when some file is not open; its output still lists the open ones.
  const out = await exec("/usr/sbin/lsof", ["-Fn", "--", ...paths], { timeout: 3000 })
    .then((r) => r.stdout)
    .catch((e: { stdout?: string; code?: number }) => (e.code === 1 ? (e.stdout ?? "") : undefined));
  if (out === undefined) return undefined;
  return new Set(
    out
      .split("\n")
      .filter((l) => l.startsWith("n"))
      .map((l) => l.slice(1)),
  );
}

/**
 * Background work of a Claude session still running, as read from its transcript: shell commands
 * run in the background and monitors. A command ends with a task notification that has a status
 * (completed, failed, killed, stopped) or when the agent stops it; a monitor also ends when it
 * expires. A command that never ends (a dev server) counts only while it writes output or was just
 * launched, so a server left running does not keep the session busy. Any other command runs while its
 * output file is held open (lsof), however quiet it is.
 */
export async function runningTasks(transcript: string): Promise<string[]> {
  const tail = await readTail(transcript, 4 * 1024 * 1024).catch(() => "");
  if (!tail.includes("backgroundTaskId") && !tail.includes('"timeoutMs"')) return [];
  const labels = new Map<string, string>(); // tool-use id -> description
  const servers = new Set<string>(); // tool-use ids of commands that start a server
  const tasks = new Map<string, { label: string; at: number; output?: string; until?: number; server?: boolean }>();
  const ended = new Set<string>();
  for (const line of tail.split("\n")) {
    if (line.includes('"run_in_background":true') || line.includes('"name":"Monitor"')) {
      try {
        const entry = JSON.parse(line) as {
          message?: { content?: { type?: string; id?: string; name?: string; input?: Record<string, unknown> }[] };
        };
        for (const c of entry.message?.content ?? []) {
          if (c.type !== "tool_use" || !c.id) continue;
          const d = c.input?.description ?? c.input?.command;
          if (typeof d === "string") labels.set(c.id, d.split("\n")[0].slice(0, 80));
          const { command, description } = c.input ?? {};
          if (
            (typeof command === "string" && SERVER_COMMAND.test(command)) ||
            (typeof description === "string" && SERVER_DESCRIPTION.test(description))
          ) {
            servers.add(c.id);
          }
        }
      } catch {
        // A line cut by the tail, or not JSON.
      }
    }
    const at = lineTime(line);
    const bg = line.match(/"backgroundTaskId":"([\w-]+)"(?:,"backgroundOutputPath":"([^"]+)")?/);
    if (bg) {
      const use = line.match(/"tool_use_id":"([\w-]+)"/)?.[1];
      tasks.set(bg[1], {
        label: (use && labels.get(use)) || "background command",
        at,
        output: bg[2],
        server: !!use && servers.has(use),
      });
    }
    const mon = line.match(/"taskId":"([\w-]+)","timeoutMs":(\d+),"persistent":(true|false)/);
    if (mon && mon[3] === "false") {
      const use = line.match(/"tool_use_id":"([\w-]+)"/)?.[1];
      tasks.set(mon[1], { label: (use && labels.get(use)) || "monitor", at, until: at + Number(mon[2]) });
    }
    for (const n of line.matchAll(/<task-id>([\w-]+)<\/task-id>((?:(?!<\/task-notification>).)*)/g)) {
      if (n[2].includes("<status>") || n[2].includes("Monitor expired")) ended.add(n[1]);
    }
    for (const n of line.matchAll(/stopped task: ([\w-]+)/g)) ended.add(n[1]);
  }
  const now = Date.now();
  const running: string[] = [];
  // A command's output file stays open by its shell until the command exits: the surest sign.
  const pending = [...tasks].filter(([id, t]) => !ended.has(id) && t.output).map(([, t]) => t.output as string);
  const open = await openFiles(pending);
  await Promise.all(
    [...tasks].map(async ([id, t]) => {
      if (ended.has(id)) return;
      if (t.until !== undefined) {
        if (now < t.until) running.push(`monitor: ${t.label}`);
        return;
      }
      const alive = open && t.output ? open.has(t.output) : undefined;
      if (alive === false) return;
      if (alive && !t.server) {
        running.push(t.label);
        return;
      }
      // A server stays up for good, and without lsof nothing says whether it ended: count it
      // while it writes output or was just launched.
      const written = t.output ? ((await stat(t.output).catch(() => undefined))?.mtimeMs ?? 0) : 0;
      if (now - Math.max(written, t.at) < TASK_QUIET_MS) running.push(t.label);
    }),
  );
  return running;
}

/** Time of a transcript entry: its own timestamp is the last one in the line. */
function lineTime(line: string): number {
  const all = [...line.matchAll(/"timestamp":"([^"]+)"/g)];
  return all.length ? Date.parse(all[all.length - 1][1]) || 0 : 0;
}

/**
 * Whether to list an agent: a Claude session in VS Code whose tab was closed is hidden, unless it is
 * still working or needs you.
 */
export function isListed(a: Agent): boolean {
  return a.tabOpen !== false || a.state === "working" || a.state === "needs-input";
}

async function claudeSessions(): Promise<ClaudeSessionFile[]> {
  const files = await readdir(CLAUDE_SESSIONS_DIR).catch(() => [] as string[]);
  const sessions = await Promise.all(
    files.filter((f) => f.endsWith(".json")).map((f) => readJson<ClaudeSessionFile>(join(CLAUDE_SESSIONS_DIR, f))),
  );
  return sessions.filter((s): s is ClaudeSessionFile => !!s && !!s.pid && !!s.sessionId && alive(s.pid));
}

export async function readAgentEvent(sessionId: string): Promise<AgentEvent | undefined> {
  return readJson<AgentEvent>(join(AGENT_EVENTS_DIR, `${sessionId}.json`));
}

async function processes(): Promise<Map<number, Proc>> {
  const { stdout } = await exec("/bin/ps", ["-axww", "-o", "pid=,ppid=,args="], { maxBuffer: 16 * 1024 * 1024 });
  const map = new Map<number, Proc>();
  for (const line of stdout.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m) map.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), args: m[3] });
  }
  return map;
}

/** The agent kind of a process, from its executable or, for node/bun scripts, its script name. */
function otherAgentKind(args: string): string | undefined {
  const parts = args.split(/\s+/);
  const exe = basename(parts[0] ?? "");
  if (OTHER_AGENTS[exe]) return exe;
  if (/^(node|bun|deno)$/.test(exe)) {
    const script = parts.slice(1).find((p) => !p.startsWith("-"));
    const name = script ? basename(script).replace(/\.(m?js|ts)$/, "") : "";
    if (OTHER_AGENTS[name]) return name;
  }
  return undefined;
}

async function processCwd(pid: number): Promise<string | undefined> {
  try {
    const { stdout } = await exec("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]);
    return stdout
      .split("\n")
      .find((l) => l.startsWith("n"))
      ?.slice(1);
  } catch {
    return undefined;
  }
}

/** First ancestor that is an app's main binary (not a helper): the app hosting the agent. */
function hostAppPid(pid: number, procs: Map<number, Proc>): number | undefined {
  let p = procs.get(pid);
  for (let i = 0; p && i < 30; i++) {
    const exe = p.args.split(" -")[0];
    if (p.pid !== pid && /\.app\/Contents\/MacOS\//.test(exe) && !/Helper/.test(exe)) return p.pid;
    if (p.ppid <= 1) return undefined;
    p = procs.get(p.ppid);
  }
  return undefined;
}

/** The window of the host app that shows this project. */
function pickWindow(windows: RuntimeWindow[], cwd: string, project: string): RuntimeWindow | undefined {
  if (windows.length <= 1) return windows[0];
  const home = homedir();
  const tilde = cwd.startsWith(home) ? `~${cwd.slice(home.length)}` : cwd;
  const score = (w: RuntimeWindow) => {
    const t = w.title ?? "";
    if (project && (t.endsWith(`— ${project}`) || t.endsWith(`- ${project}`))) return 4;
    if (t.includes(cwd) || t.includes(tilde)) return 3;
    if (project && t.includes(project)) return 2;
    return 0;
  };
  let best: RuntimeWindow | undefined;
  let bestScore = 0;
  for (const w of windows) {
    const s = score(w);
    if (s > bestScore) {
      best = w;
      bestScore = s;
    }
  }
  return best ?? windows[0];
}

function claudeState(
  s: ClaudeSessionFile,
  ev: AgentEvent | undefined,
  seen: { map: Record<string, number>; since: number },
): { state: AgentState; since?: number; message?: string } {
  const prompted = s.promptedAt ?? 0;
  if (ev?.event === "Notification" && ev.at >= prompted) {
    return { state: "needs-input", since: ev.at, message: ev.message };
  }
  if (s.status === "busy") return { state: "working", since: s.statusUpdatedAt };
  const finishedAt = s.statusUpdatedAt ?? 0;
  // A session that finished while you were looking at it counts as seen (the registry's
  // status is written a moment after the Stop hook, hence the margin).
  const watchedAt = ev?.event === "Stop" && ev.focused ? ev.at + 10_000 : 0;
  const seenAt = Math.max(seen.map[s.sessionId] ?? 0, seen.since, watchedAt);
  if (prompted && finishedAt >= prompted && finishedAt > seenAt) return { state: "done", since: finishedAt };
  if (s.statusUpdatedAt && Date.now() - s.statusUpdatedAt > staleAfterMs()) {
    return { state: "stale", since: s.statusUpdatedAt };
  }
  return { state: "idle", since: s.statusUpdatedAt };
}

export async function listAgents(): Promise<Agent[]> {
  const [sessions, procs, windows, seen] = await Promise.all([
    claudeSessions(),
    processes(),
    listWindows().catch(() => [] as RuntimeWindow[]),
    loadSeen(),
  ]);

  const agents: Agent[] = [];

  for (const s of sessions) {
    const ev = await readAgentEvent(s.sessionId);
    const { state, since, message } = claudeState(s, ev, seen);
    const project = basename(s.cwd);
    agents.push({
      id: s.sessionId,
      kind: "claude",
      kindLabel: "Claude Code",
      name: s.name || project,
      cwd: s.cwd,
      project,
      state,
      stateSince: since,
      message,
      pid: s.pid,
      entrypoint: s.entrypoint,
    });
  }
  await markOpenTabs(agents).catch(() => undefined);
  await Promise.all(
    agents.map(async (a) => {
      const path = await claudeTranscript(a);
      if (!path) return;
      const [tokens, subagents, tasks] = await Promise.all([
        readContextTokens(path).catch(() => undefined),
        runningSubagents(path).catch(() => [] as string[]),
        runningTasks(path).catch(() => [] as string[]),
      ]);
      a.contextTokens = tokens;
      // The session's own turn ended but a sub-agent or background task it launched is still at work.
      if ((subagents.length || tasks.length) && a.state !== "working" && a.state !== "needs-input") {
        a.state = "working";
        a.message = [
          subagents.length && `Sub-agent${subagents.length > 1 ? "s" : ""} running: ${subagents.join(", ")}`,
          tasks.length && `Task${tasks.length > 1 ? "s" : ""} running: ${tasks.join(", ")}`,
        ]
          .filter(Boolean)
          .join(" · ");
      }
    }),
  );

  // Time left of the running tasks, estimated from each project's past tasks.
  const working = agents.filter((a) => a.kind === "claude" && a.state === "working");
  const paths = await Promise.all(working.map((a) => claudeTranscript(a)));
  const estimates = await estimateTasks(paths.filter((p): p is string => !!p)).catch(
    () => new Map<string, TaskEstimate>(),
  );
  working.forEach((a, i) => {
    const p = paths[i];
    if (p) a.estimate = estimates.get(p);
  });

  const claudePids = new Set(sessions.map((s) => s.pid));
  for (const p of procs.values()) {
    if (claudePids.has(p.pid)) continue;
    const kind = otherAgentKind(p.args);
    if (!kind) continue;
    // Skip child processes of the same agent (wrappers that spawn the real binary).
    const parent = procs.get(p.ppid);
    if (parent && otherAgentKind(parent.args) === kind) continue;
    const cwd = (await processCwd(p.pid)) ?? "";
    const project = cwd ? basename(cwd) : kind;
    agents.push({
      id: `${kind}-${p.pid}`,
      kind,
      kindLabel: OTHER_AGENTS[kind],
      name: project,
      cwd,
      project,
      state: "running",
      pid: p.pid,
    });
  }

  for (const a of agents) {
    const host = hostAppPid(a.pid, procs);
    if (!host) continue;
    const appWindows = windows.filter((w) => w.pid === host);
    const win = pickWindow(appWindows, a.cwd, a.project);
    a.hostApp = { pid: host, bundleId: win?.app.bundleId, name: win?.app.name };
    a.window = win;
    a.workspace = win?.workspace;
  }

  // A finished session you are looking at right now (you went to it yourself, not through
  // the extension) counts as seen.
  for (const a of agents) {
    if (a.state === "done" && (await isWatching(a))) {
      await markSeen(a.id);
      a.state = "idle";
    }
  }

  return agents.sort(
    (a, b) =>
      STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) ||
      // Within a state: waiting longest first for states that need you, most recent first otherwise.
      (a.state === "needs-input" || a.state === "done"
        ? (a.stateSince ?? 0) - (b.stateSince ?? 0)
        : (b.stateSince ?? 0) - (a.stateSince ?? 0)),
  );
}

// ---------- are you looking at it? ----------

/** Seconds since the last keyboard or mouse input. */
async function idleSeconds(): Promise<number> {
  try {
    const { stdout } = await exec("/usr/sbin/ioreg", ["-c", "IOHIDSystem", "-d", "4"]);
    const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(stdout);
    return m ? Number(m[1]) / 1e9 : 0;
  } catch {
    return 0;
  }
}

/**
 * Whether the user is looking at this agent right now: at the keyboard, its window focused and,
 * for a Claude session in VS Code, its tab the active one (VS Code titles read "<tab> — <folder>",
 * long tab titles end with an ellipsis). Mirrors the check in the hook script.
 */
export async function isWatching(a: Agent): Promise<boolean> {
  if (!a.window) return false;
  const [win, idle] = await Promise.all([focusedWindow(), idleSeconds()]);
  if (!win || win.id !== a.window.id || idle > 60) return false;
  if (a.entrypoint !== "claude-vscode" || !a.name || a.name === a.project) return true;
  const title = win.title ?? "";
  const at = title.lastIndexOf(" — ");
  const tab = (at >= 0 ? title.slice(0, at) : title).trim();
  if (tab.endsWith("…")) {
    const short = tab.slice(0, -1).trimEnd();
    return short.length >= 4 && a.name.startsWith(short);
  }
  return tab === a.name;
}

// ---------- focusing ----------

/** Switch to the agent's workspace and window, and for Claude in VS Code, open its session tab. */
export async function focusAgent(a: Agent): Promise<void> {
  if (a.window) {
    if (a.workspace) await focusWorkspace(a.workspace.rawName);
    await windowAction("focus", a.window.id);
  } else if (a.hostApp?.bundleId) {
    await exec("/usr/bin/open", ["-b", a.hostApp.bundleId]);
  }
  if (a.kind === "claude" && a.entrypoint === "claude-vscode") {
    await exec("/usr/bin/open", [`vscode://anthropic.claude-code/open?session=${encodeURIComponent(a.id)}`]).catch(
      () => undefined,
    );
  }
  await markSeen(a.id);
}

// ---------- closing ----------

/** Agents that can be closed from here: Claude Code sessions that are not working or waiting. */
/** How long a Claude session may stay idle before the menu bar closes it; 0 when turned off. */
export function autoCloseIdleMs(): number {
  const raw = getPreferenceValues<Preferences>().autoCloseIdleMinutes;
  const minutes = Number(String(raw ?? "60").replace(",", ".") || "60");
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 0;
}

/**
 * Close the Claude sessions idle for longer than the preference allows: idle, stale, and finished
 * ones whose result has waited that long unread (the conversation is kept and can be resumed).
 * Never one that is working (sub-agents and background tasks included) or needs you, nor the one
 * you are looking at. Returns the ids closed.
 */
export async function autoCloseIdle(agents: Agent[]): Promise<Set<string>> {
  const closed = new Set<string>();
  const limit = autoCloseIdleMs();
  if (!limit) return closed;
  const now = Date.now();
  for (const a of agents) {
    if (!canClose(a)) continue;
    if (!a.stateSince || now - a.stateSince < limit) continue;
    if (await isWatching(a).catch(() => true)) continue;
    if (await closeAgent(a, "auto").catch(() => false)) closed.add(a.id);
  }
  return closed;
}

export function canClose(a: Agent): boolean {
  return a.kind === "claude" && (a.state === "idle" || a.state === "stale" || a.state === "done");
}

/**
 * Stop an agent's process (SIGTERM, then SIGKILL after 3 s). Claude conversations are saved,
 * so a closed session can be reopened from Claude's history. Returns true if it stopped.
 */
export async function closeAgent(a: Agent, by: ClosedSession["by"] = "you"): Promise<boolean> {
  if (!alive(a.pid)) return true;
  if (a.kind === "claude") {
    // Guard against pid reuse: the session file for this pid must still name this session.
    const current = await readJson<ClaudeSessionFile>(join(CLAUDE_SESSIONS_DIR, `${a.pid}.json`));
    if (current?.sessionId !== a.id) throw new Error("This session is no longer running under the same process");
  }
  process.kill(a.pid, "SIGTERM");
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 100));
    if (!alive(a.pid)) break;
  }
  if (alive(a.pid)) {
    process.kill(a.pid, "SIGKILL");
    await new Promise((r) => setTimeout(r, 300));
  }
  const stopped = !alive(a.pid);
  if (stopped && a.kind === "claude") {
    await rm(join(AGENT_EVENTS_DIR, `${a.id}.json`), { force: true });
    await recordClosed(a, by).catch(() => undefined);
  }
  return stopped;
}

// ---------- closed sessions ----------

/** A Claude session the extension closed, kept so you can see what went and resume it. */
export interface ClosedSession {
  id: string;
  name: string;
  project: string;
  cwd: string;
  entrypoint?: string;
  /** "auto": closed by the menu bar after the idle limit; "you": closed from the extension. */
  by: "auto" | "you";
  closedAt: number;
  /** State it was in, and since when, when it was closed. */
  state: AgentState;
  stateSince?: number;
}

const CLOSED_PATH = join(homedir(), ".config", "onlywm", "closed-sessions.json");
/** Closed sessions are shown for this long. */
export const CLOSED_KEEP_MS = 24 * 3600_000;

async function readClosed(): Promise<ClosedSession[]> {
  const list = await readJson<ClosedSession[]>(CLOSED_PATH);
  return Array.isArray(list) ? list : [];
}

async function writeClosed(list: ClosedSession[]): Promise<void> {
  await mkdir(join(homedir(), ".config", "onlywm"), { recursive: true });
  const tmp = `${CLOSED_PATH}.tmp`;
  await writeFile(tmp, JSON.stringify(list), "utf8");
  await rename(tmp, CLOSED_PATH);
}

async function recordClosed(a: Agent, by: ClosedSession["by"]): Promise<void> {
  const now = Date.now();
  const list = (await readClosed()).filter((c) => c.id !== a.id && now - c.closedAt < CLOSED_KEEP_MS);
  list.unshift({
    id: a.id,
    name: a.name,
    project: a.project,
    cwd: a.cwd,
    entrypoint: a.entrypoint,
    by,
    closedAt: now,
    state: a.state,
    stateSince: a.stateSince,
  });
  await writeClosed(list.slice(0, 200));
}

/**
 * Sessions closed in the last 24 hours, newest first. One that runs again (you resumed it) is
 * dropped from the record: it is listed as a live session instead.
 */
export async function listClosed(running: Agent[]): Promise<ClosedSession[]> {
  const all = await readClosed();
  const live = new Set(running.map((a) => a.id));
  const now = Date.now();
  const kept = all.filter((c) => !live.has(c.id) && now - c.closedAt < CLOSED_KEEP_MS);
  if (kept.length !== all.length) await writeClosed(kept).catch(() => undefined);
  return kept;
}

export async function forgetClosed(id: string): Promise<void> {
  await writeClosed((await readClosed()).filter((c) => c.id !== id));
}

/** Reopen a closed session: in VS Code through the Claude extension, otherwise in a terminal. */
export async function resumeClosed(c: ClosedSession): Promise<void> {
  if (c.entrypoint === "claude-vscode") {
    await exec("/usr/bin/open", [`vscode://anthropic.claude-code/open?session=${encodeURIComponent(c.id)}`]);
    return;
  }
  const script = `tell application "Terminal" to do script "cd " & quoted form of ${JSON.stringify(c.cwd)} & " && claude --resume ${c.id}"`;
  await exec("/usr/bin/osascript", ["-e", script, "-e", 'tell application "Terminal" to activate']);
}

/** The shell command that resumes a closed session. */
export function resumeCommand(c: ClosedSession): string {
  return `cd ${JSON.stringify(c.cwd)} && claude --resume ${c.id}`;
}

// ---------- helpers for views ----------

export function needsYou(a: Agent): boolean {
  return a.state === "needs-input" || a.state === "done";
}

export function since(ms?: number): string {
  if (!ms) return "";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h${m % 60 ? ` ${m % 60}m` : ""}`;
  return `${Math.floor(h / 24)}d`;
}

export function workspaceText(a: Agent): string {
  const ws = a.workspace;
  if (!ws) return "";
  return ws.displayName && ws.displayName !== ws.rawName ? ws.displayName : `#${ws.rawName}`;
}

/** Path of a Claude session transcript, if it can be found. */
export async function claudeTranscript(a: Agent): Promise<string | undefined> {
  if (a.kind !== "claude") return undefined;
  const projects = join(homedir(), ".claude", "projects");
  const guess = join(projects, a.cwd.replace(/[^A-Za-z0-9]/g, "-"), `${a.id}.jsonl`);
  if (await stat(guess).catch(() => undefined)) return guess;
  const dirs = await readdir(projects).catch(() => [] as string[]);
  for (const d of dirs) {
    const p = join(projects, d, `${a.id}.jsonl`);
    if (await stat(p).catch(() => undefined)) return p;
  }
  return undefined;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((c) => c && typeof c === "object" && (c as { type?: string }).type === "text")
      .map((c) => (c as { text?: string }).text ?? "")
      .join("\n");
  }
  return "";
}

async function readTail(path: string, bytes: number): Promise<string> {
  const fh = await open(path, "r");
  try {
    const size = (await fh.stat()).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    return buf.toString("utf8");
  } finally {
    await fh.close();
  }
}

interface Usage {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

/** Tokens in the session's current context: the input of its last main-thread turn. */
export async function readContextTokens(path: string): Promise<number | undefined> {
  for (const bytes of [256 * 1024, 2 * 1024 * 1024]) {
    const lines = (await readTail(path, bytes)).split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line.includes('"usage"')) continue;
      let e: { type?: string; isSidechain?: boolean; message?: { usage?: Usage } };
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      const u = e.message?.usage;
      if (e.type !== "assistant" || e.isSidechain || !u) continue;
      return (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    }
  }
  return undefined;
}

/** The last prompt and the last answer of a Claude session, read from the end of its transcript. */
export async function lastExchange(a: Agent): Promise<{ prompt?: string; reply?: string } | undefined> {
  const path = await claudeTranscript(a);
  if (!path) return undefined;
  const fh = await open(path, "r");
  try {
    const size = (await fh.stat()).size;
    const len = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    const lines = buf.toString("utf8").split("\n").reverse();
    let prompt: string | undefined;
    let reply: string | undefined;
    for (const line of lines) {
      if (prompt && reply) break;
      let entry: { type?: string; isMeta?: boolean; message?: { content?: unknown } };
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const text = textOf(entry.message?.content).trim();
      if (!text) continue;
      if (entry.type === "assistant" && !reply) reply = text;
      else if (entry.type === "user" && !entry.isMeta && !prompt && !text.startsWith("<")) prompt = text;
    }
    return { prompt, reply };
  } finally {
    await fh.close();
  }
}
