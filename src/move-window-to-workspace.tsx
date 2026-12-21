import { Action, ActionPanel, Color, Icon, List } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { focusWorkspace, focusedWindow, listWorkspaces, windowAction } from "./lib/cli";
import { perform, workspaceLabel } from "./lib/actions";

export default function Command() {
  const { data, isLoading } = useCachedPromise(
    async () => {
      const [win, workspaces] = await Promise.all([focusedWindow(), listWorkspaces()]);
      return { win, workspaces };
    },
    [],
    { failureToastOptions: { title: "Could not load workspaces" } },
  );
  const win = data?.win;

  return (
    <List
      isLoading={isLoading}
      navigationTitle={win ? `Move “${win.title || win.app.name}”` : "Move Window to Workspace"}
      searchBarPlaceholder="Move the focused window to…"
    >
      {!isLoading && !win && (
        <List.EmptyView icon={Icon.AppWindow} title="No focused window" description="Focus a managed window first." />
      )}
      {win && (
        <List.Section title={`${win.app.name ?? ""} — ${win.title ?? ""}`}>
          {data!.workspaces.map((w) => {
            const here = win.workspace?.rawName === w.rawName;
            return (
              <List.Item
                key={w.id}
                title={w.displayName || w.rawName}
                subtitle={w.displayName !== w.rawName ? `#${w.rawName}` : undefined}
                icon={here ? { source: Icon.CircleFilled, tintColor: Color.Green } : Icon.Circle}
                keywords={[w.rawName]}
                accessories={[
                  ...(here ? [{ tag: { value: "current", color: Color.Green } }] : []),
                  { text: w.display?.name },
                  { icon: Icon.AppWindow, text: String(w.counts.total) },
                ]}
                actions={
                  <ActionPanel>
                    <Action
                      title="Move Window"
                      icon={Icon.ArrowRight}
                      onAction={() =>
                        perform(() => windowAction("move-to-workspace", win.id, w.rawName), {
                          success: `Moved to ${workspaceLabel(w)}`,
                          close: true,
                        })
                      }
                    />
                    <Action
                      title="Move Window and Follow"
                      icon={Icon.ArrowRightCircle}
                      onAction={() =>
                        perform(
                          async () => {
                            await windowAction("move-to-workspace", win.id, w.rawName);
                            await focusWorkspace(w.rawName);
                            await windowAction("focus", win.id).catch(() => undefined);
                          },
                          { close: true },
                        )
                      }
                    />
                  </ActionPanel>
                }
              />
            );
          })}
        </List.Section>
      )}
    </List>
  );
}
