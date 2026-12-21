import { Action, ActionPanel, Color, Icon, List, open, Keyboard } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import {
  captureAction,
  captureStatus,
  cliPath,
  command,
  getCapabilities,
  listWindows,
  listWorkspaces,
  ping,
  version,
} from "./lib/cli";
import { settingsPath } from "./lib/config";
import { restartOmniWM } from "./lib/reload";
import { perform } from "./lib/actions";

async function load() {
  const alive = await ping();
  if (!alive) return { alive };
  const [ver, caps, capture, workspaces, windows] = await Promise.all([
    version().catch(() => "?"),
    getCapabilities().catch(() => undefined),
    captureStatus().catch(() => undefined),
    listWorkspaces().catch(() => []),
    listWindows().catch(() => []),
  ]);
  return { alive, ver, caps, capture, workspaces, windows };
}

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(load);
  const capturing = data?.capture && data.capture.phase !== "idle";

  const common = (
    <>
      <Action
        title="Restart OmniWM"
        icon={Icon.RotateClockwise}
        shortcut={{ modifiers: ["cmd", "shift"], key: "r" }}
        onAction={async () => {
          await restartOmniWM();
          revalidate();
        }}
      />
      <Action
        title="Open OmniWM Settings"
        icon={Icon.Gear}
        onAction={() => perform(() => command("open-settings"), { close: true })}
      />
      <Action title="Open Settings.luau" icon={Icon.Document} onAction={() => open(settingsPath())} />
      <Action
        title="Refresh"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={revalidate}
      />
    </>
  );

  const row = (title: string, value: string | undefined, icon: Icon, tint?: Color) => (
    <List.Item
      title={title}
      icon={tint ? { source: icon, tintColor: tint } : icon}
      accessories={[{ text: value ?? "—" }]}
      actions={
        <ActionPanel>
          {common}
          {value && <Action.CopyToClipboard title="Copy Value" content={value} />}
        </ActionPanel>
      }
    />
  );

  const managed = data?.windows ?? [];
  return (
    <List isLoading={isLoading}>
      <List.Section title="OmniWM">
        {row(
          "Connection",
          data ? (data.alive ? "Running" : "Not reachable") : undefined,
          Icon.Plug,
          data?.alive ? Color.Green : Color.Red,
        )}
        {row("Version", data?.ver, Icon.Info)}
        {row("Protocol", data?.caps ? String(data.caps.protocolVersion) : undefined, Icon.Code)}
        {row("Workspaces", data?.workspaces ? String(data.workspaces.length) : undefined, Icon.AppWindowGrid3x3)}
        {row(
          "Managed Windows",
          data?.windows
            ? `${managed.length} (${managed.filter((w) => w.mode === "floating").length} floating)`
            : undefined,
          Icon.AppWindow,
        )}
        {row("CLI", cliPath(), Icon.Terminal)}
        {row("Settings File", settingsPath(), Icon.Document)}
      </List.Section>
      <List.Section title="Diagnostics Capture" subtitle={data?.capture?.phase}>
        {capturing ? (
          <List.Item
            title="Stop Capture"
            subtitle={`phase: ${data?.capture?.phase}`}
            icon={{ source: Icon.Stop, tintColor: Color.Red }}
            actions={
              <ActionPanel>
                <Action
                  title="Stop Capture"
                  icon={Icon.Stop}
                  onAction={() => perform(() => captureAction("stop"), { success: "Capture stopped" }).then(revalidate)}
                />
                {common}
              </ActionPanel>
            }
          />
        ) : (
          (["trace", "performance"] as const).map((kind) => (
            <List.Item
              key={kind}
              title={`Start ${kind === "trace" ? "Trace" : "Performance"} Capture`}
              icon={kind === "trace" ? Icon.Bug : Icon.Gauge}
              actions={
                <ActionPanel>
                  <Action
                    title="Start Capture"
                    icon={Icon.Play}
                    onAction={() =>
                      perform(() => captureAction("start", kind), { success: `${kind} capture started` }).then(
                        revalidate,
                      )
                    }
                  />
                  {common}
                </ActionPanel>
              }
            />
          ))
        )}
        {typeof data?.capture?.artifact === "string" && (
          <List.Item
            title="Last Capture"
            subtitle={data.capture.artifact}
            icon={Icon.Document}
            actions={
              <ActionPanel>
                <Action.ShowInFinder path={data.capture.artifact} />
                <Action.CopyToClipboard title="Copy Path" content={data.capture.artifact} />
              </ActionPanel>
            }
          />
        )}
      </List.Section>
    </List>
  );
}
