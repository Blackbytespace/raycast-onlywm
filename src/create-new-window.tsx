import { Action, ActionPanel, Detail, Icon, LaunchProps, List, Toast, getApplications, showToast } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { useEffect, useRef } from "react";
import { listWindows } from "./lib/cli";
import { createWindow } from "./lib/new-window";
import { listRunningApps } from "./lib/running-apps";

interface AppRow {
  name: string;
  bundleId: string;
  path?: string;
  running: boolean;
  windows: number;
}

async function loadApps(): Promise<AppRow[]> {
  const [running, installed, windows] = await Promise.all([
    listRunningApps(),
    getApplications().catch(() => []),
    listWindows().catch(() => []),
  ]);
  const counts = new Map<string, number>();
  for (const w of windows) if (w.app.bundleId) counts.set(w.app.bundleId, (counts.get(w.app.bundleId) ?? 0) + 1);
  const rows: AppRow[] = running.map((a) => ({ ...a, running: true, windows: counts.get(a.bundleId) ?? 0 }));
  const seen = new Set(rows.map((r) => r.bundleId));
  for (const a of installed) {
    if (!a.bundleId || seen.has(a.bundleId)) continue;
    seen.add(a.bundleId);
    rows.push({ name: a.name, bundleId: a.bundleId, path: a.path, running: false, windows: 0 });
  }
  return rows;
}

function matchApp(rows: AppRow[], query: string): AppRow | undefined {
  const q = query.toLowerCase();
  const byName = (pred: (n: string) => boolean) =>
    rows.find((r) => r.running && pred(r.name.toLowerCase())) ?? rows.find((r) => pred(r.name.toLowerCase()));
  return byName((n) => n === q) ?? byName((n) => n.startsWith(q)) ?? byName((n) => n.includes(q));
}

export default function Command(props: LaunchProps<{ arguments: Arguments.CreateNewWindow }>) {
  const quick = props.arguments.app?.trim();
  const { data, isLoading } = useCachedPromise(loadApps, [], {
    failureToastOptions: { title: "Could not list applications" },
  });
  const handled = useRef(false);

  useEffect(() => {
    if (!quick || !data || handled.current) return;
    handled.current = true;
    const match = matchApp(data, quick);
    if (match) createWindow(match);
    else showToast({ style: Toast.Style.Failure, title: `No application matches "${quick}"` });
  }, [quick, data]);

  if (quick && (isLoading || (data && matchApp(data, quick)))) return <Detail isLoading markdown="" />;

  const rows = data ?? [];
  const section = (title: string, items: AppRow[]) => (
    <List.Section title={title} subtitle={String(items.length)}>
      {items.map((r) => (
        <List.Item
          key={r.bundleId}
          title={r.name}
          icon={r.path ? { fileIcon: r.path } : Icon.AppWindow}
          keywords={[r.bundleId]}
          accessories={
            r.running
              ? [{ icon: Icon.AppWindow, text: String(r.windows), tooltip: `${r.windows} managed window(s)` }]
              : [{ text: "not running" }]
          }
          actions={
            <ActionPanel>
              <Action
                title={r.running ? "New Window in Current Workspace" : "Open in Current Workspace"}
                icon={Icon.PlusSquare}
                onAction={() => createWindow(r)}
              />
              <Action
                title="Open Without Moving"
                icon={Icon.Plus}
                shortcut={{ modifiers: ["cmd"], key: "return" }}
                onAction={() => createWindow(r, false)}
              />
              <Action.CopyToClipboard title="Copy Bundle ID" content={r.bundleId} />
            </ActionPanel>
          }
        />
      ))}
    </List.Section>
  );

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Create a new window of…">
      {section(
        "Running",
        rows.filter((r) => r.running),
      )}
      {section(
        "Other Applications",
        rows.filter((r) => !r.running),
      )}
    </List>
  );
}
