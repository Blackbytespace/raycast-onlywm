import { Action, ActionPanel, Color, Icon, List, Keyboard } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { DIRECTIONS, RuntimeDisplay, command, focusWorkspace, listDisplays, listWorkspaces } from "./lib/cli";
import { perform } from "./lib/actions";

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(
    async () => {
      const [displays, workspaces] = await Promise.all([listDisplays(), listWorkspaces()]);
      return { displays, workspaces };
    },
    [],
    { failureToastOptions: { title: "Could not load displays" } },
  );

  return (
    <List isLoading={isLoading} isShowingDetail searchBarPlaceholder="Search displays…">
      {data?.displays.map((d) => {
        const wsOnDisplay = data.workspaces.filter((w) => w.display?.id === d.id);
        return (
          <List.Item
            key={d.id}
            title={d.name}
            icon={d.isCurrent ? { source: Icon.Monitor, tintColor: Color.Green } : Icon.Monitor}
            accessories={[
              ...(d.isMain ? [{ tag: "main" }] : []),
              ...(d.isCurrent ? [{ tag: { value: "focused", color: Color.Green } }] : []),
            ]}
            detail={<DisplayDetail d={d} workspaceNames={wsOnDisplay.map((w) => w.displayName || w.rawName)} />}
            actions={
              <ActionPanel>
                {d.activeWorkspace && (
                  <Action
                    title="Focus Display"
                    icon={Icon.Eye}
                    onAction={() => perform(() => focusWorkspace(d.activeWorkspace!.rawName), { close: true })}
                  />
                )}
                <ActionPanel.Submenu title="Swap Current Workspace with Monitor" icon={Icon.Switch}>
                  {DIRECTIONS.map((dir) => (
                    <Action
                      key={dir}
                      title={dir[0].toUpperCase() + dir.slice(1)}
                      onAction={() =>
                        perform(() => command("swap-workspace-with-monitor", dir), { success: `Swapped ${dir}` }).then(
                          revalidate,
                        )
                      }
                    />
                  ))}
                </ActionPanel.Submenu>
                <ActionPanel.Submenu title="Switch to Workspace on This Display" icon={Icon.AppWindowGrid3x3}>
                  {wsOnDisplay.map((w) => (
                    <Action
                      key={w.id}
                      title={w.displayName || w.rawName}
                      onAction={() => perform(() => focusWorkspace(w.rawName), { close: true })}
                    />
                  ))}
                </ActionPanel.Submenu>
                <Action
                  title="Focus Next Monitor"
                  icon={Icon.ArrowRight}
                  onAction={() => perform(() => command("focus-monitor", "next"), { close: true })}
                />
                <Action
                  title="Focus Previous Monitor"
                  icon={Icon.ArrowLeft}
                  onAction={() => perform(() => command("focus-monitor", "prev"), { close: true })}
                />
                <Action
                  title="Rescue Offscreen Windows"
                  icon={Icon.Binoculars}
                  onAction={() =>
                    perform(() => command("rescue-offscreen-windows"), { success: "Rescued offscreen windows" })
                  }
                />
                <Action.CopyToClipboard title="Copy Display UUID" content={d.uuid ?? d.id} />
                <Action
                  title="Refresh"
                  icon={Icon.ArrowClockwise}
                  shortcut={Keyboard.Shortcut.Common.Refresh}
                  onAction={revalidate}
                />
              </ActionPanel>
            }
          />
        );
      })}
    </List>
  );
}

function DisplayDetail(props: { d: RuntimeDisplay; workspaceNames: string[] }) {
  const { d } = props;
  const f = d.frame;
  const gaps = [d.outerGapTop, d.outerGapRight, d.outerGapBottom, d.outerGapLeft].map((g) => g ?? 0).join(" / ");
  return (
    <List.Item.Detail
      metadata={
        <List.Item.Detail.Metadata>
          <List.Item.Detail.Metadata.Label
            title="Active Workspace"
            text={d.activeWorkspace ? d.activeWorkspace.displayName || d.activeWorkspace.rawName : "—"}
          />
          <List.Item.Detail.Metadata.TagList title="Workspaces">
            {props.workspaceNames.map((n) => (
              <List.Item.Detail.Metadata.TagList.Item key={n} text={n} />
            ))}
          </List.Item.Detail.Metadata.TagList>
          <List.Item.Detail.Metadata.Separator />
          <List.Item.Detail.Metadata.Label title="Resolution" text={f ? `${f.width} × ${f.height}` : "—"} />
          <List.Item.Detail.Metadata.Label title="Origin" text={f ? `${f.x}, ${f.y}` : "—"} />
          <List.Item.Detail.Metadata.Label title="Orientation" text={d.orientation ?? "—"} />
          <List.Item.Detail.Metadata.Label title="Main Display" text={d.isMain ? "Yes" : "No"} />
          <List.Item.Detail.Metadata.Label title="Notch" text={d.hasNotch ? "Yes" : "No"} />
          <List.Item.Detail.Metadata.Label title="Menu Bar Height" text={String(d.menuBarHeight ?? "—")} />
          <List.Item.Detail.Metadata.Separator />
          <List.Item.Detail.Metadata.Label title="Inner Gap" text={String(d.innerGap ?? 0)} />
          <List.Item.Detail.Metadata.Label title="Outer Gaps (T/R/B/L)" text={gaps} />
          <List.Item.Detail.Metadata.Separator />
          <List.Item.Detail.Metadata.Label title="ID" text={d.id} />
          <List.Item.Detail.Metadata.Label title="UUID" text={d.uuid ?? "—"} />
        </List.Item.Detail.Metadata>
      }
    />
  );
}
