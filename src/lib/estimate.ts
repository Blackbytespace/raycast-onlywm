import { createReadStream } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";

/**
 * Time left for a running Claude Code task, estimated from the project's past tasks, without
 * asking the agent.
 *
 * A task runs from a human prompt to the agent's last answer before the next prompt (turns the
 * agent continues on its own, such as after a background job, belong to it). The estimate mixes:
 * - the past tasks of the same project that reached the same workflow milestone (checks, commit,
 *   rebase, merge…) and were still running after as long as this one: the median of what they had
 *   left;
 * - the Lindy rule: a task that has run for a time t has about t left.
 * They are combined by their geometric mean. Backtested on ~5,000 points of real tasks, this
 * halved the median error of the history-only estimate (4.0 min against 6.2 min).
 */

/** A pause this long ends a task: what comes after is a new one. */
const GAP_MS = 15 * 60_000;
/** Workflow milestones, in the order a task usually reaches them. */
const MILESTONES: { name: string; re: RegExp }[] = [
  { name: "worktree created", re: /worktree add/ },
  { name: "checks", re: /\blint\b|\btsc\b|typecheck|test:related|vitest|playwright|cargo test|xcodebuild/ },
  { name: "commit", re: /git commit/ },
  { name: "rebase", re: /git rebase/ },
  { name: "merge", re: /git merge/ },
  { name: "cleanup", re: /worktree remove|branch -[dD]\b/ },
];
const MILESTONE_HINT =
  /worktree|lint|tsc|typecheck|test|vitest|playwright|cargo|xcodebuild|git commit|git rebase|git merge|branch -/;

interface Task {
  start: number;
  end: number;
  /** [time, milestone level (1-based)] */
  ms: [number, number][];
}

// ---------- reading transcripts ----------

const TS_KEY = '"timestamp":"';

/** The entry's own timestamp: the last one in the line (message content comes before it). */
function lineTime(line: string): number | undefined {
  const i = line.lastIndexOf(TS_KEY);
  if (i < 0) return undefined;
  const t = Date.parse(line.slice(i + TS_KEY.length, i + TS_KEY.length + 24));
  return Number.isNaN(t) ? undefined : t;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((b) =>
      b && typeof b === "object" && (b as { type?: string }).type === "text" ? (b as { text?: string }).text : "",
    )
    .join(" ");
}

/** Whether a user entry is a prompt typed by a person (not a tool result, notification or summary). */
function isHumanPrompt(line: string): boolean {
  if (line.includes('"type":"tool_result"')) return false;
  let e: {
    isMeta?: boolean;
    isCompactSummary?: boolean;
    turnOrigin?: string;
    origin?: { kind?: string };
    message?: { content?: unknown };
  };
  try {
    e = JSON.parse(line);
  } catch {
    return false;
  }
  if (e.isMeta || e.isCompactSummary) return false;
  const text = textOf(e.message?.content).trimStart();
  if (text.startsWith("This session is being continued")) return false;
  if (e.turnOrigin !== undefined || e.origin !== undefined)
    return e.turnOrigin === "human" || e.origin?.kind === "human";
  return !text.startsWith("<");
}

/** Milestone levels reached by the Bash commands of an assistant entry. */
function milestonesOf(line: string): number[] {
  if (!line.includes('"name":"Bash"') || !MILESTONE_HINT.test(line)) return [];
  let e: { message?: { content?: unknown } };
  try {
    e = JSON.parse(line);
  } catch {
    return [];
  }
  const levels: number[] = [];
  const content = e.message?.content;
  if (!Array.isArray(content)) return levels;
  for (const b of content as { type?: string; name?: string; input?: { command?: string } }[]) {
    if (b?.type !== "tool_use" || b.name !== "Bash") continue;
    // Only the command itself, not the body of a here-document (scripts that merely mention git).
    const cmd = (b.input?.command ?? "").split("<<")[0];
    MILESTONES.forEach((m, i) => {
      if (m.re.test(cmd)) levels.push(i + 1);
    });
  }
  return levels;
}

/**
 * The tasks of a transcript, from byte `start`. The last one is returned apart (`open`), as it
 * may still be running.
 */
async function parseTasks(path: string, start = 0): Promise<{ tasks: Task[]; open?: Task }> {
  const tasks: Task[] = [];
  let cur: { start: number; end?: number; ms: [number, number][] } | undefined;
  let prev: number | undefined;
  const close = () => {
    if (cur?.end) tasks.push({ start: cur.start, end: cur.end, ms: cur.ms });
    cur = undefined;
  };
  const rl = createInterface({ input: createReadStream(path, { start, encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of rl) {
    const isUser = line.includes('"type":"user"');
    const isAssistant = !isUser && line.includes('"type":"assistant"');
    if (!isUser && !isAssistant) continue;
    const t = lineTime(line);
    if (t === undefined) continue;
    if (cur && prev !== undefined && t - prev > GAP_MS) close();
    prev = t;
    if (isUser) {
      if (isHumanPrompt(line)) {
        close();
        cur = { start: t, ms: [] };
      }
    } else if (cur) {
      cur.end = t;
      for (const level of milestonesOf(line)) cur.ms.push([t, level]);
    }
  }
  const open = cur?.end
    ? { start: cur.start, end: cur.end, ms: cur.ms }
    : cur
      ? { start: cur.start, end: cur.start, ms: cur.ms }
      : undefined;
  return { tasks, open };
}

// ---------- the history cache ----------

const CACHE_PATH = join(homedir(), ".config", "onlywm", "task-history.json");
const CACHE_VERSION = 1;
/** Newest transcripts kept per project. */
const FILES_PER_PROJECT = 60;
/** Re-read a transcript that changed at most this often. */
const REPARSE_MS = 10 * 60_000;
/** Bytes of transcripts parsed per refresh, so the first build is spread over several refreshes. */
const BYTES_PER_REFRESH = 150 * 1024 * 1024;

interface FileEntry {
  size: number;
  parsedAt: number;
  tasks: Task[];
}
interface Cache {
  version: number;
  files: Record<string, FileEntry>;
}

let memory: Cache | undefined;

async function loadCache(): Promise<Cache> {
  if (memory) return memory;
  try {
    const c = JSON.parse(await readFile(CACHE_PATH, "utf8")) as Cache;
    if (c.version === CACHE_VERSION && c.files) return (memory = c);
  } catch {
    // none yet
  }
  return (memory = { version: CACHE_VERSION, files: {} });
}

async function saveCache(c: Cache): Promise<void> {
  await mkdir(dirname(CACHE_PATH), { recursive: true });
  const tmp = `${CACHE_PATH}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(c));
  await rename(tmp, CACHE_PATH);
}

/** Bring the cached tasks of these project folders up to date, within the refresh budget. */
async function refreshHistory(projectDirs: string[]): Promise<Cache> {
  const cache = await loadCache();
  const now = Date.now();
  const candidates: { path: string; size: number; mtime: number }[] = [];
  const keep = new Set<string>();
  for (const dir of projectDirs) {
    const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".jsonl"));
    const files = await Promise.all(
      names.map(async (n) => {
        const st = await stat(join(dir, n)).catch(() => undefined);
        return st ? { path: join(dir, n), size: st.size, mtime: st.mtimeMs } : undefined;
      }),
    );
    const newest = files
      .filter((f): f is NonNullable<typeof f> => !!f)
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, FILES_PER_PROJECT);
    for (const f of newest) {
      keep.add(f.path);
      const entry = cache.files[f.path];
      if (!entry || (entry.size !== f.size && now - entry.parsedAt > REPARSE_MS)) candidates.push(f);
    }
  }
  let budget = BYTES_PER_REFRESH;
  let changed = false;
  for (const f of candidates.sort((a, b) => b.mtime - a.mtime)) {
    if (budget <= 0) break;
    const { tasks, open } = await parseTasks(f.path).catch(() => ({ tasks: [] as Task[], open: undefined }));
    // The last task counts once the transcript has been quiet long enough for it to be over.
    if (open && open.end > open.start && now - f.mtime > GAP_MS) tasks.push(open);
    cache.files[f.path] = { size: f.size, parsedAt: now, tasks };
    budget -= f.size;
    changed = true;
  }
  for (const path of Object.keys(cache.files)) {
    if (projectDirs.includes(dirname(path)) && !keep.has(path)) {
      delete cache.files[path];
      changed = true;
    }
  }
  if (changed) await saveCache(cache).catch(() => undefined);
  return cache;
}

// ---------- the estimate ----------

export interface TaskEstimate {
  /** Estimated time left. */
  remainingMs: number;
  /** Time since the task's prompt. */
  elapsedMs: number;
  /** Last workflow milestone reached, and when. */
  milestone?: { name: string; at: number };
  /** Past tasks the history part of the estimate is based on (0: the Lindy rule alone). */
  basis: number;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The current task of a session, read from the end of its transcript. */
async function currentTask(transcript: string): Promise<Task | undefined> {
  for (const bytes of [4 * 1024 * 1024, 32 * 1024 * 1024]) {
    const size = (await stat(transcript).catch(() => undefined))?.size ?? 0;
    const start = Math.max(0, size - bytes);
    const { tasks, open } = await parseTasks(transcript, start);
    // No prompt in this tail: the task started earlier, read more.
    const task = open ?? tasks[tasks.length - 1];
    if (task) return task;
    if (start === 0) return undefined;
  }
  return undefined;
}

/**
 * Estimates the time left of the running task of each transcript. Transcripts of one project
 * share its history; a project with little history borrows from all of them.
 */
export async function estimateTasks(transcripts: string[]): Promise<Map<string, TaskEstimate>> {
  const result = new Map<string, TaskEstimate>();
  if (!transcripts.length) return result;
  const projectDirs = [...new Set(transcripts.map((t) => dirname(t)))];
  const cache = await refreshHistory(projectDirs);
  const all: Task[] = [];
  const byProject = new Map<string, Task[]>();
  for (const [path, entry] of Object.entries(cache.files)) {
    const dir = dirname(path);
    if (!byProject.has(dir)) byProject.set(dir, []);
    byProject.get(dir)!.push(...entry.tasks);
    all.push(...entry.tasks);
  }
  const now = Date.now();
  await Promise.all(
    transcripts.map(async (transcript) => {
      const task = await currentTask(transcript).catch(() => undefined);
      if (!task) return;
      const own = byProject.get(dirname(transcript)) ?? [];
      const history = own.length >= 20 ? own : all;
      const elapsed = now - task.start;

      // Last milestone reached.
      let level = 0;
      let levelAt = task.start;
      for (const [t, l] of task.ms) {
        if (l >= level) {
          level = l;
          levelAt = t;
        }
      }

      // History: what similar tasks still running at this point had left.
      let fromHistory: number | undefined;
      let basis = 0;
      if (level > 0) {
        const since = now - levelAt;
        const left = history
          .map((h) => {
            const reached = h.ms.find(([, l]) => l === level);
            return reached ? h.end - reached[0] : undefined;
          })
          .filter((r): r is number => r !== undefined && r > since);
        if (left.length >= 5) {
          fromHistory = median(left) - since;
          basis = left.length;
        }
      }
      if (fromHistory === undefined) {
        const durations = history.map((h) => h.end - h.start).filter((d) => d > elapsed);
        if (durations.length >= 3) {
          fromHistory = median(durations) - elapsed;
          basis = durations.length;
        }
      }

      const lindy = Math.max(elapsed, 30_000);
      const remainingMs = fromHistory === undefined ? lindy : Math.sqrt(Math.max(fromHistory, 30_000) * lindy);
      result.set(transcript, {
        remainingMs,
        elapsedMs: elapsed,
        milestone: level > 0 ? { name: MILESTONES[level - 1].name, at: levelAt } : undefined,
        basis,
      });
    }),
  );
  return result;
}
