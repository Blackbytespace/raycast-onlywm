import {
  Action,
  ActionPanel,
  Alert,
  Color,
  Form,
  Icon,
  List,
  confirmAlert,
  useNavigation,
  Keyboard,
} from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { RuntimeWindow, listWindows, listWorkspaces, markAction, windowAction } from "./lib/cli";
import { appIcon, appPaths } from "./lib/apps";
import { createWindow } from "./lib/new-window";
import { SCRATCHPAD_SLOTS, WorkspaceSubmenu, perform, workspaceLabel } from "./lib/actions";

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(
    async () => {
      const [windows, workspaces, paths] = await Promise.all([listWindows(), listWorkspaces(), appPaths()]);
      return { windows, workspaces, paths };
    },
    [],
    { failureToastOptions: { title: "Could not load windows" } },
  );

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search windows by title, app or workspace…">
      {data?.windows.map((w) => (
        <WindowItem key={w.id} w={w} data={data} revalidate={revalidate} />
      ))}
    </List>
  );
}

function WindowItem(props: {
  w: RuntimeWindow;
  data: { workspaces: Awaited<ReturnType<typeof listWorkspaces>>; paths: Map<string, string> };
  revalidate: () => void;
}) {
  const { w, data, revalidate } = props;
  const ws = w.workspace;
  const accessories: List.Item.Accessory[] = [];
  if (w.isFocused) accessories.push({ tag: { value: "focused", color: Color.Green } });
  if (w.isScratchpad)
    accessories.push({ tag: { value: `scratchpad ${w.scratchpadIndex ?? ""}`.trim(), color: Color.Purple } });
  if (w.mode === "floating") accessories.push({ icon: Icon.Layers, tooltip: "Floating" });
  if (w.isFullscreen) accessories.push({ icon: Icon.Maximize, tooltip: "Fullscreen" });
  if (ws) accessories.push({ icon: Icon.AppWindowGrid3x3, text: ws.displayName || ws.rawName, tooltip: "Workspace" });

  return (
    <List.Item
      title={w.title || w.app.name || "Untitled"}
      subtitle={w.title ? w.app.name : undefined}
      icon={appIcon(data.paths, w.app.bundleId)}
      keywords={[w.app.name ?? "", ws?.displayName ?? "", ws?.rawName ?? ""]}
      accessories={accessories}
      actions={
        <ActionPanel>
          <ActionPanel.Section>
            <Action
              title="Focus Window"
              icon={Icon.Eye}
              onAction={() => perform(() => windowAction("focus", w.id), { close: true })}
            />
            <Action
              title="Summon to the Right"
              icon={Icon.ArrowRightCircle}
              shortcut={Keyboard.Shortcut.Common.Save}
              onAction={() => perform(() => windowAction("summon-right", w.id), { close: true })}
            />
            <WorkspaceSubmenu
              title="Move to Workspace"
              shortcut={{ modifiers: ["cmd"], key: "m" }}
              workspaces={data.workspaces}
              exclude={ws?.rawName}
              onSelect={(t) =>
                perform(() => windowAction("move-to-workspace", w.id, t.rawName), {
                  success: `Moved to ${workspaceLabel(t)}`,
                }).then(revalidate)
              }
            />
            <Action
              title={w.mode === "floating" ? "Tile Window" : "Float Window"}
              icon={Icon.Layers}
              shortcut={{ modifiers: ["cmd"], key: "f" }}
              onAction={() =>
                perform(() => windowAction("toggle-floating", w.id), { success: "Toggled floating" }).then(revalidate)
              }
            />
            <ActionPanel.Submenu
              title="Assign to Scratchpad"
              icon={Icon.Tray}
              shortcut={{ modifiers: ["cmd", "shift"], key: "p" }}
            >
              {SCRATCHPAD_SLOTS.map((n) => (
                <Action
                  key={n}
                  title={`Scratchpad ${n}`}
                  onAction={() =>
                    perform(() => windowAction("assign-to-scratchpad", w.id, String(n)), {
                      success: `Assigned to scratchpad ${n}`,
                    }).then(revalidate)
                  }
                />
              ))}
            </ActionPanel.Submenu>
            {w.app.bundleId && (
              <Action
                title="New Window of This App Here"
                icon={Icon.PlusSquare}
                shortcut={{ modifiers: ["cmd", "shift"], key: "n" }}
                onAction={() => createWindow({ bundleId: w.app.bundleId!, name: w.app.name ?? "App", running: true })}
              />
            )}
            <Action.Push
              title="Mark Window…"
              icon={Icon.Bookmark}
              shortcut={{ modifiers: ["cmd", "shift"], key: "k" }}
              target={<MarkForm window={w} />}
            />
          </ActionPanel.Section>
          <ActionPanel.Section>
            <Action
              title="Close Window"
              icon={Icon.XMarkCircle}
              style={Action.Style.Destructive}
              shortcut={{ modifiers: ["ctrl"], key: "x" }}
              onAction={async () => {
                if (
                  await confirmAlert({
                    title: `Close "${w.title || w.app.name}"?`,
                    primaryAction: { title: "Close", style: Alert.ActionStyle.Destructive },
                  })
                ) {
                  await perform(() => windowAction("close", w.id), { success: "Window closed" });
                  revalidate();
                }
              }}
            />
          </ActionPanel.Section>
          <ActionPanel.Section>
            <Action.CopyToClipboard title="Copy Window Title" content={w.title ?? ""} />
            <Action.CopyToClipboard title="Copy Window ID" content={w.id} />
            <Action
              title="Refresh"
              icon={Icon.ArrowClockwise}
              shortcut={Keyboard.Shortcut.Common.Refresh}
              onAction={revalidate}
            />
          </ActionPanel.Section>
        </ActionPanel>
      }
    />
  );
}

/** Marks apply to the focused window, so focus the window first, then mark it. */
function MarkForm(props: { window: RuntimeWindow }) {
  const { pop } = useNavigation();
  return (
    <Form
      navigationTitle="Mark Window"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Set Mark"
            icon={Icon.Bookmark}
            onSubmit={async (v: { name: string }) => {
              const name = v.name.trim();
              if (!name) return;
              const ok = await perform(
                async () => {
                  await windowAction("focus", props.window.id);
                  await markAction("set", name);
                },
                { success: `Marked as "${name}"`, failure: "Could not set mark" },
              );
              if (ok) pop();
            }}
          />
        </ActionPanel>
      }
    >
      <Form.Description title="Window" text={`${props.window.app.name ?? ""} — ${props.window.title ?? ""}`} />
      <Form.TextField id="name" title="Mark Name" placeholder="e.g. editor" autoFocus />
      <Form.Description text="Marks are runtime-only: they are lost when OmniWM restarts. The window is focused to set the mark." />
    </Form>
  );
}
