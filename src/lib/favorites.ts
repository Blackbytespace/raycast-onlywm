import { LocalStorage } from "@raycast/api";

export interface Favorite {
  /** Words after `omniwmctl command`. */
  argv: string[];
  title: string;
}

const KEY = "favorite-commands";

export async function loadFavorites(): Promise<Favorite[]> {
  const raw = await LocalStorage.getItem<string>(KEY);
  try {
    return raw ? (JSON.parse(raw) as Favorite[]) : [];
  } catch {
    return [];
  }
}

export function sameArgv(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export async function saveFavorites(list: Favorite[]): Promise<void> {
  await LocalStorage.setItem(KEY, JSON.stringify(list));
}

export async function addFavorite(f: Favorite): Promise<void> {
  const list = await loadFavorites();
  if (!list.some((x) => sameArgv(x.argv, f.argv))) await saveFavorites([...list, f]);
}

export async function removeFavorite(argv: string[]): Promise<void> {
  await saveFavorites((await loadFavorites()).filter((x) => !sameArgv(x.argv, argv)));
}

export async function moveFavorite(argv: string[], delta: number): Promise<void> {
  const list = await loadFavorites();
  const i = list.findIndex((x) => sameArgv(x.argv, argv));
  const j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  await saveFavorites(list);
}
