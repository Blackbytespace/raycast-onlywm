import { Action, ActionPanel, Color, Icon, List, Keyboard } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { command, focusedWindow, listWindows } from "./lib/cli";
import { appIcon, appPaths } from "./lib/apps";
import { SCRATCHPAD_SLOTS, perform } from "./lib/actions";

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(
    async () => {
      const [windows, focused, paths] = await Promise.all([listWindows(), focusedWindow(), appPaths()]);
      return { windows: windows.filter((w) => w.isScratchpad), focused, paths };
    },
    [],
    { failureToastOptions: { title: "Could not load scratchpads" } },
  );

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search scratchpads…">
      {SCRATCHPAD_SLOTS.map((n) => {
        const wins = data?.windows.filter((w) => w.scratchpadIndex === n) ?? [];
        const shown = wins.some((w) => w.isVisible);
        const first = wins[0];
        return (
          <List.Item
            key={n}
            title={`Scratchpad ${n}`}
            subtitle={wins.map((w) => w.app.name).join(", ") || "Empty"}
            icon={first ? appIcon(data?.paths, first.app.bundleId) : Icon.Tray}
            keywords={wins.map((w) => `${w.app.name} ${w.title}`)}
            accessories={[
              ...(shown ? [{ tag: { value: "shown", color: Color.Green } }] : []),
              ...(wins.length
                ? [{ icon: Icon.AppWindow, text: String(wins.length), tooltip: wins.map((w) => w.title).join("\n") }]
                : []),
            ]}
            actions={
              <ActionPanel>
                <Action
                  title={shown ? "Hide Scratchpad" : "Show Scratchpad"}
                  icon={Icon.Eye}
                  onAction={() => perform(() => command("scratchpad", "toggle", String(n)), { close: true })}
                />
                <Action
                  title="Assign Focused Window"
                  icon={Icon.Download}
                  shortcut={{ modifiers: ["cmd", "shift"], key: "a" }}
                  onAction={() =>
                    perform(() => command("scratchpad", "assign", String(n)), {
                      success: data?.focused
                        ? `Assigned ${data.focused.app.name ?? "window"} to scratchpad ${n}`
                        : `Assigned to scratchpad ${n}`,
                    }).then(revalidate)
                  }
                />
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
