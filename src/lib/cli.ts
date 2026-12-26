import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getPreferenceValues } from "@raycast/api";

const exec = promisify(execFile);

export interface RuntimeWorkspace {
  id: string;
  rawName: string;
  displayName: string;
  number?: number;
  layout: string;
  display?: { id: string; name: string; isMain: boolean };
  isCurrent: boolean;
  isFocused: boolean;
  isVisible: boolean;
  counts: { total: number; tiled: number; floating: number; scratchpad: number };
}

export interface RuntimeDisplay {
  id: string;
  name: string;
  uuid?: string;
  isMain: boolean;
  isCurrent: boolean;
  activeWorkspace?: { rawName: string; displayName: string; number?: number; id: string };
  frame?: { x: number; y: number; width: number; height: number };
  orientation?: string;
  hasNotch?: boolean;
  innerGap?: number;
  outerGapLeft?: number;
  outerGapRight?: number;
  outerGapTop?: number;
  outerGapBottom?: number;
  menuBarHeight?: number;
}

export interface WorkspaceRef {
  id: string;
  rawName: string;
  displayName: string;
  number?: number;
}

export interface RuntimeWindow {
  id: string;
  pid: number;
  windowId: number;
  title?: string;
  app: { bundleId?: string; name?: string };
  display?: { id: string; name: string };
  workspace?: WorkspaceRef;
  mode: "tiling" | "floating";
  frame?: { x: number; y: number; width: number; height: number };
  isFocused: boolean;
  isVisible: boolean;
  isFullscreen: boolean;
  isAppHidden: boolean;
  isScratchpad: boolean;
  scratchpadIndex?: number;
  hiddenReason?: string;
  focusRank?: number;
}

export interface WindowMark {
  name: string;
  id: string;
  title?: string;
  app?: { bundleId?: string; name?: string };
  workspace?: WorkspaceRef;
}

export interface AppRule {
  id: string;
  position: number;
  bundleId: string;
  appNameSubstring?: string;
  titleSubstring?: string;
  titleRegex?: string;
  axRole?: string;
  axSubrole?: string;
  layout: "auto" | "tile" | "float";
  assignToWorkspace?: string;
  assignToWorkspaceForAllWindows?: boolean;
  initialContainerPrimarySpan?: number;
  minWidth?: number;
  minHeight?: number;
  scratchpad?: number;
  borderPlacement?: "above" | "below";
  exemptFromInactiveDimming?: boolean;
  isValid: boolean;
  validationMessages: string[];
  invalidRegexMessage?: string;
}

export interface Dimming {
  enabled: boolean;
  direction: "dark" | "light";
  strength: number;
}

export interface CapabilityCommand {
  name: string;
  path: string;
  summary: string;
  commandWords: string[];
  layoutCompatibility: string;
  arguments: { kind: string; summary: string }[];
}

export interface Capabilities {
  appVersion: string;
  protocolVersion: number;
  commands: CapabilityCommand[];
}

export function cliPath(): string {
  const { omniwmctlPath } = getPreferenceValues<Preferences>();
  return omniwmctlPath?.trim() || "/opt/homebrew/bin/omniwmctl";
}

interface Envelope<T> {
  ok: boolean;
  status?: string;
  code?: string;
  error?: string;
  message?: string;
  result?: { kind: string; payload: T };
}

/** Results that mean "nothing to do" (e.g. renaming to the current name): treated as success. */
const BENIGN_CODES = new Set(["no_change"]);

export class OmniWMError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

function parseEnvelope<T>(text: string | undefined): Envelope<T> | undefined {
  if (!text?.trim().startsWith("{")) return undefined;
  try {
    return JSON.parse(text) as Envelope<T>;
  } catch {
    return undefined;
  }
}

function describe(env: Envelope<unknown>): string {
  const detail = env.error || env.message;
  const code = env.code?.replace(/_/g, " ");
  return detail || code || env.status || "omniwmctl returned an error";
}

export async function run<T>(args: string[]): Promise<Envelope<T>> {
  let stdout: string;
  try {
    ({ stdout } = await exec(cliPath(), [...args, "--format", "json"], { timeout: 10_000 }));
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stderr?: string; stdout?: string };
    if (err.code === "ENOENT") {
      throw new OmniWMError(`omniwmctl not found at ${cliPath()}. Set its path in the extension preferences.`);
    }
    // A non-zero exit still prints a JSON envelope on stdout.
    const env = parseEnvelope<T>(err.stdout);
    if (env) {
      if (env.code && BENIGN_CODES.has(env.code)) return env;
      throw new OmniWMError(describe(env), env.code);
    }
    const msg = (err.stderr || err.stdout || err.message).trim().replace(/^error:\s*/, "");
    throw new OmniWMError(msg || "omniwmctl failed");
  }
  const env = parseEnvelope<T>(stdout);
  if (!env) throw new OmniWMError("Unexpected output from omniwmctl");
  if (!env.ok && !(env.code && BENIGN_CODES.has(env.code))) throw new OmniWMError(describe(env), env.code);
  return env;
}

export async function listWorkspaces(): Promise<RuntimeWorkspace[]> {
  const env = await run<{ workspaces: RuntimeWorkspace[] }>(["query", "workspaces"]);
  return env.result?.payload.workspaces ?? [];
}

export async function listDisplays(): Promise<RuntimeDisplay[]> {
  const env = await run<{ displays: RuntimeDisplay[] }>(["query", "displays"]);
  return env.result?.payload.displays ?? [];
}

export async function focusWorkspace(name: string): Promise<void> {
  await run(["workspace", "focus-name", name]);
}

export async function renameWorkspace(name: string, displayName: string): Promise<void> {
  await run(["workspace", "rename", name, displayName]);
}

export async function listWindows(): Promise<RuntimeWindow[]> {
  const env = await run<{ windows: RuntimeWindow[] }>(["query", "windows", "--sort", "mru"]);
  return env.result?.payload.windows ?? [];
}

export async function focusedWindow(): Promise<RuntimeWindow | undefined> {
  try {
    const env = await run<{ window?: RuntimeWindow }>(["query", "focused-window"]);
    return env.result?.payload.window ?? undefined;
  } catch {
    return undefined;
  }
}

export async function windowAction(action: string, id: string, ...rest: string[]): Promise<void> {
  await run(["window", action, id, ...rest]);
}

export async function listMarks(): Promise<WindowMark[]> {
  const env = await run<{ marks: WindowMark[] }>(["window", "mark", "list"]);
  return env.result?.payload.marks ?? [];
}

export async function markAction(action: "set" | "focus" | "summon" | "remove", name: string): Promise<void> {
  await run(["window", "mark", action, name]);
}

/** Run `omniwmctl command <words...>`. */
export async function command(...words: string[]): Promise<void> {
  await run(["command", ...words]);
}

export async function listRules(): Promise<AppRule[]> {
  const env = await run<{ rules: AppRule[] }>(["query", "rules"]);
  return (env.result?.payload.rules ?? []).sort((a, b) => a.position - b.position);
}

export async function ruleAction(args: string[]): Promise<void> {
  await run(["rule", ...args]);
}

export async function getDimming(): Promise<Dimming> {
  const env = await run<Dimming>(["query", "inactive-dimming"]);
  return env.result!.payload;
}

export async function getCapabilities(): Promise<Capabilities> {
  const env = await run<Capabilities>(["query", "capabilities"]);
  return env.result!.payload;
}

export async function shellAction(...args: string[]): Promise<void> {
  await run(["shell", ...args]);
}

export async function shellProfile(): Promise<string | undefined> {
  const env = await run<{ profile?: string }>(["query", "shell-widgets"]);
  return env.result?.payload.profile;
}

export async function moveWorkspaceToMonitor(name: string, direction: string, force = false): Promise<void> {
  await run(["workspace", "move-to-monitor", name, direction, ...(force ? ["--force"] : [])]);
}

export async function captureStatus(): Promise<{ phase: string; artifact?: string; [k: string]: unknown }> {
  const env = await run<{ phase: string }>(["capture", "status"]);
  return env.result!.payload;
}

export async function captureAction(...args: string[]): Promise<void> {
  await run(["capture", ...args]);
}

export async function ping(): Promise<boolean> {
  try {
    await exec(cliPath(), ["ping"], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export async function version(): Promise<string> {
  const { stdout } = await exec(cliPath(), ["version"], { timeout: 3000 });
  return stdout.trim();
}

export const DIRECTIONS = ["left", "right", "up", "down"] as const;

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
