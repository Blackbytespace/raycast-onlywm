import { Icon, LaunchType, MenuBarExtra, launchCommand, open } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { RuntimeWorkspace, command, focusWorkspace, listWorkspaces } from "./lib/cli";
import { settingsPath } from "./lib/config";

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(listWorkspaces, [], { keepPreviousData: true });
  const workspaces = data ?? [];
  const current = workspaces.find((w) => w.isCurrent) ?? workspaces.find((w) => w.isFocused);

  const byDisplay = new Map<string, RuntimeWorkspace[]>();
  for (const w of workspaces) {
    const key = w.display?.name ?? "Not on a display";
    if (!byDisplay.has(key)) byDisplay.set(key, []);
    byDisplay.get(key)!.push(w);
  }

  const run = async (fn: () => Promise<unknown>) => {
    await fn().catch(() => undefined);
    revalidate();
  };

  return (
    <MenuBarExtra
      isLoading={isLoading}
      icon={Icon.AppWindowGrid3x3}
      title={current ? current.displayName || current.rawName : undefined}
      tooltip="OmniWM workspace"
    >
      {[...byDisplay.entries()].map(([display, list]) => (
        <MenuBarExtra.Section key={display} title={display}>
          {list.map((w) => (
            <MenuBarExtra.Item
              key={w.id}
              icon={w.isCurrent ? Icon.CircleFilled : w.isVisible ? Icon.CircleProgress50 : Icon.Circle}
              title={w.displayName || w.rawName}
              subtitle={w.counts.total ? `${w.counts.total}` : undefined}
              onAction={() => run(() => focusWorkspace(w.rawName))}
            />
          ))}
        </MenuBarExtra.Section>
      ))}
      <MenuBarExtra.Section>
        <MenuBarExtra.Item
          title="Previous Workspace"
          icon={Icon.ArrowUp}
          onAction={() => run(() => command("switch-workspace", "prev"))}
        />
        <MenuBarExtra.Item
          title="Next Workspace"
          icon={Icon.ArrowDown}
          onAction={() => run(() => command("switch-workspace", "next"))}
        />
        <MenuBarExtra.Item
          title="Toggle Overview"
          icon={Icon.AppWindowGrid3x3}
          onAction={() => run(() => command("toggle-overview"))}
        />
      </MenuBarExtra.Section>
      <MenuBarExtra.Section>
        <MenuBarExtra.Item
          title="Manage Workspaces…"
          icon={Icon.List}
          onAction={() => launchCommand({ name: "list-workspaces", type: LaunchType.UserInitiated })}
        />
        <MenuBarExtra.Item
          title="OmniWM Settings…"
          icon={Icon.Gear}
          onAction={() => run(() => command("open-settings"))}
        />
        <MenuBarExtra.Item title="Open settings.luau" icon={Icon.Document} onAction={() => open(settingsPath())} />
      </MenuBarExtra.Section>
    </MenuBarExtra>
  );
}
