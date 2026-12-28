import { Icon, Image, getApplications } from "@raycast/api";

/** Bundle id → app path. A plain object, not a Map, so it survives Raycast's JSON cache. */
export type AppPaths = Record<string, string>;

let cache: Promise<AppPaths> | undefined;

/** Bundle id → app path, for app icons. */
export function appPaths(): Promise<AppPaths> {
  cache ??= getApplications().then(
    (apps) => Object.fromEntries(apps.filter((a) => a.bundleId).map((a) => [a.bundleId!, a.path])),
    () => ({}),
  );
  return cache;
}

export function appIcon(paths: AppPaths | undefined, bundleId?: string): Image.ImageLike {
  // Older cached data may hold a Map turned into {} by JSON: a plain lookup is safe either way.
  const path = bundleId && paths && typeof paths === "object" ? paths[bundleId] : undefined;
  return path ? { fileIcon: path } : Icon.AppWindow;
}

export async function appNames(): Promise<Map<string, string>> {
  const apps = await getApplications().catch(() => []);
  return new Map(apps.filter((a) => a.bundleId).map((a) => [a.bundleId!, a.name]));
}
