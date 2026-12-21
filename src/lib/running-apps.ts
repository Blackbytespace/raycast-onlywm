import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

export interface RunningApp {
  name: string;
  bundleId: string;
  path?: string;
  pid?: number;
}

const SELF = new Set(["com.raycast.macos"]);

/** Parse `lsappinfo list` output into regular (Foreground) apps. Exported for testing. */
export function parseLsappinfo(text: string): RunningApp[] {
  const apps = new Map<string, RunningApp>();
  // Each entry starts with ` N) "Name" ASN:...` at the start of a line.
  const entries = text.split(/\n(?=\s*\d+\) ")/);
  for (const entry of entries) {
    const name = /^\s*\d+\) "(.*?)" ASN:/.exec(entry)?.[1];
    const bundleId = /bundleID="([^"]+)"/.exec(entry)?.[1];
    if (!name || !bundleId || !/type="Foreground"/.test(entry) || SELF.has(bundleId)) continue;
    if (apps.has(bundleId)) continue;
    const path = /bundle path="([^"]+)"/.exec(entry)?.[1];
    const pid = Number(/pid = (\d+)/.exec(entry)?.[1]);
    apps.set(bundleId, { name, bundleId, path, pid: Number.isFinite(pid) ? pid : undefined });
  }
  return [...apps.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function listRunningApps(): Promise<RunningApp[]> {
  const { stdout } = await exec("/usr/bin/lsappinfo", ["list"], { maxBuffer: 16 * 1024 * 1024, timeout: 5000 });
  return parseLsappinfo(stdout);
}
