import { Action, ActionPanel, Color, Detail, Icon, LaunchProps, List, Toast, showToast } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useEffect, useRef } from "react";
import { RuntimeWindow, focusedWindow, listWindows, windowAction } from "./lib/cli";
import { appIcon, appPaths } from "./lib/apps";
import { SCRATCHPAD_SLOTS, perform } from "./lib/actions";

async function load() {
  const [focused, windows, paths] = await Promise.all([focusedWindow(), listWindows(), appPaths()]);
  if (!focused) throw new Error("OmniWM reports no focused window");
  return { focused, scratch: windows.filter((w) => w.isScratchpad), paths };
}

function assign(win: RuntimeWindow, slot: number) {
  return perform(() => windowAction("assign-to-scratchpad", win.id, String(slot)), {
    success: `Moved ${win.app.name ?? "window"} to scratchpad ${slot}`,
    close: true,
    failure: "Could not move window to scratchpad",
  });
}

export default function Command(props: LaunchProps<{ arguments: Arguments.MoveWindowToScratchpad }>) {
  const raw = props.arguments.slot?.trim();
  const quick = raw ? Number(raw) : undefined;
  const { data, isLoading, error } = usePromise(load, []);
  const done = useRef(false);

  // With a slot argument, move right away.
  useEffect(() => {
    if (quick === undefined || isLoading || !data || done.current) return;
    done.current = true;
    if (!SCRATCHPAD_SLOTS.includes(quick)) {
      showToast({ style: Toast.Style.Failure, title: `Scratchpad must be 1–${SCRATCHPAD_SLOTS.length}` });
      return;
    }
    assign(data.focused, quick);
  }, [quick, data, isLoading]);

  if (error) return <Detail markdown={`# No window to move\n\n${error.message}`} />;
  if (quick !== undefined && SCRATCHPAD_SLOTS.includes(quick)) return <Detail isLoading markdown="" />;

  const win = data?.focused;
  return (
    <List
      isLoading={isLoading}
      navigationTitle={win ? `Move ${win.app.name} to Scratchpad` : "Move to Scratchpad"}
      searchBarPlaceholder={win ? `Move “${win.title || win.app.name}” to scratchpad…` : "Choose a scratchpad…"}
    >
      {win &&
        SCRATCHPAD_SLOTS.map((n) => {
          const wins = data.scratch.filter((w) => w.scratchpadIndex === n);
          const current = win.isScratchpad && win.scratchpadIndex === n;
          return (
            <List.Item
              key={n}
              title={`Scratchpad ${n}`}
              subtitle={wins.map((w) => w.app.name).join(", ") || "Empty"}
              icon={wins[0] ? appIcon(data.paths, wins[0].app.bundleId) : Icon.Tray}
              keywords={[String(n), ...wins.map((w) => w.app.name ?? "")]}
              accessories={current ? [{ tag: { value: "current", color: Color.Green } }] : []}
              actions={
                <ActionPanel>
                  <Action title={`Move to Scratchpad ${n}`} icon={Icon.Download} onAction={() => assign(win, n)} />
                </ActionPanel>
              }
            />
          );
        })}
    </List>
  );
}
