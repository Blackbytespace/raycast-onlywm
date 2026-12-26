import { copyFile, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { getPreferenceValues } from "@raycast/api";
import { LuauValue, parseValue, serialize } from "./luau";

export type LayoutType = "default" | "niri" | "dwindle";

export type MonitorAssignment =
  | { type: "main" }
  | { type: "secondary" }
  | { type: "tertiary" }
  | { type: "specificDisplay"; output: { name: string; displayUUID?: string; displayId?: number } };

export interface WorkspaceConfig {
  id: string;
  name: string;
  displayName?: string;
  layoutType: LayoutType;
  monitorAssignment: MonitorAssignment;
  // Unknown extra keys are preserved as-is.
  [extra: string]: unknown;
}

export interface WorkspaceInput {
  name: string;
  displayName?: string;
  layoutType: LayoutType;
  monitorAssignment: MonitorAssignment;
}

const BLOCK_RE = /^( *)workspaces = \{/m;

export function settingsPath(): string {
  const { settingsPath } = getPreferenceValues<Preferences>();
  const p = settingsPath?.trim() || "~/.config/omniwm/settings.luau";
  return p.startsWith("~") ? homedir() + p.slice(1) : p;
}

interface Located {
  text: string;
  workspaces: WorkspaceConfig[];
  /** Offset of the opening `{` of the workspaces table. */
  start: number;
  /** Offset just past the closing `}`. */
  end: number;
  /** Indentation level (in 4-space units) of the `workspaces =` line. */
  level: number;
}

export function locateWorkspaces(text: string): Located {
  const m = BLOCK_RE.exec(text);
  if (!m) throw new Error("Could not find the `workspaces = { ... }` block in settings.luau");
  const start = m.index + m[0].length - 1;
  const { value, end } = parseValue(text, start);
  if (!Array.isArray(value)) throw new Error("`workspaces` in settings.luau is not a list");
  return {
    text,
    workspaces: value as unknown as WorkspaceConfig[],
    start,
    end,
    level: Math.round(m[1].length / 4),
  };
}

export async function readConfig(): Promise<Located> {
  const text = await readFile(settingsPath(), "utf8");
  return locateWorkspaces(text);
}

export function spliceWorkspaces(loc: Located, workspaces: WorkspaceConfig[]): string {
  const block = serialize(workspaces as unknown as LuauValue, loc.level);
  return loc.text.slice(0, loc.start) + block + loc.text.slice(loc.end);
}

async function writeWorkspaces(loc: Located, workspaces: WorkspaceConfig[]): Promise<void> {
  validate(workspaces);
  const path = settingsPath();
  const current = await readFile(path, "utf8");
  if (current !== loc.text) {
    throw new Error("settings.luau changed on disk since it was read. Refresh and try again.");
  }
  const next = spliceWorkspaces(loc, workspaces);
  // Sanity check: the new file must parse back to the same workspaces.
  const check = locateWorkspaces(next);
  if (canonical(check.workspaces) !== canonical(workspaces)) {
    throw new Error("Internal error: serialized workspaces did not round-trip. Nothing was written.");
  }
  await copyFile(path, `${path}.bak`);
  const tmp = `${path}.raycast-tmp`;
  await writeFile(tmp, next, "utf8");
  await rename(tmp, path);
}

/** JSON with object keys sorted, so key order does not affect comparison. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, (v as Record<string, unknown>)[k]]),
        )
      : v,
  );
}

function validate(workspaces: WorkspaceConfig[]) {
  if (workspaces.length === 0) throw new Error("At least one workspace must remain");
  const seen = new Set<string>();
  for (const w of workspaces) {
    const name = w.name?.trim();
    if (!name) throw new Error("Workspace name cannot be empty");
    if (seen.has(name)) throw new Error(`Duplicate workspace name "${name}"`);
    seen.add(name);
  }
}

function clean(input: WorkspaceInput): WorkspaceInput {
  const displayName = input.displayName?.trim();
  return {
    name: input.name.trim(),
    displayName: displayName ? displayName : undefined,
    layoutType: input.layoutType,
    monitorAssignment: input.monitorAssignment,
  };
}

export function nextFreeName(workspaces: WorkspaceConfig[]): string {
  const used = new Set(workspaces.map((w) => w.name));
  let n = 1;
  while (used.has(String(n))) n++;
  return String(n);
}

export async function createWorkspace(input: WorkspaceInput): Promise<WorkspaceConfig> {
  const loc = await readConfig();
  const ws: WorkspaceConfig = { id: randomUUID().toUpperCase(), ...clean(input) };
  if (ws.displayName === undefined) delete ws.displayName;
  await writeWorkspaces(loc, [...loc.workspaces, ws]);
  return ws;
}

export async function updateWorkspace(id: string, patch: Partial<WorkspaceInput>): Promise<WorkspaceConfig> {
  const loc = await readConfig();
  const idx = loc.workspaces.findIndex((w) => w.id === id);
  if (idx === -1) throw new Error("Workspace not found in settings.luau");
  const merged = { ...loc.workspaces[idx], ...patch } as WorkspaceConfig;
  merged.name = merged.name.trim();
  const dn = typeof merged.displayName === "string" ? merged.displayName.trim() : "";
  if (dn) merged.displayName = dn;
  else delete merged.displayName;
  const list = [...loc.workspaces];
  list[idx] = merged;
  await writeWorkspaces(loc, list);
  return merged;
}

export async function deleteWorkspace(id: string): Promise<void> {
  const loc = await readConfig();
  const list = loc.workspaces.filter((w) => w.id !== id);
  if (list.length === loc.workspaces.length) throw new Error("Workspace not found in settings.luau");
  await writeWorkspaces(loc, list);
}

/** App rules (`assignToWorkspace = "<name>"`) that point at a workspace name. */
export function findRuleReferences(text: string, name: string): number {
  const escaped = name.replace(/[\\"]/g, (c) => `\\${c}`);
  return text.split(`assignToWorkspace = "${escaped}"`).length - 1;
}

export function describeMonitor(m: MonitorAssignment | undefined): string {
  if (!m) return "main";
  return m.type === "specificDisplay" ? m.output.name : m.type;
}
