import { Icon, Image, getApplications } from "@raycast/api";

let cache: Promise<Map<string, string>> | undefined;

/** Map of bundle id → app path, for app icons. */
export function appPaths(): Promise<Map<string, string>> {
  cache ??= getApplications().then(
    (apps) => new Map(apps.filter((a) => a.bundleId).map((a) => [a.bundleId!, a.path])),
    () => new Map(),
  );
  return cache;
}

export function appIcon(paths: Map<string, string> | undefined, bundleId?: string): Image.ImageLike {
  const path = bundleId ? paths?.get(bundleId) : undefined;
  return path ? { fileIcon: path } : Icon.AppWindow;
}

export async function appNames(): Promise<Map<string, string>> {
  const apps = await getApplications().catch(() => []);
  return new Map(apps.filter((a) => a.bundleId).map((a) => [a.bundleId!, a.name]));
}
