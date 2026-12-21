import {
  Action,
  ActionPanel,
  Icon,
  Keyboard,
  Toast,
  closeMainWindow,
  popToRoot,
  showHUD,
  showToast,
} from "@raycast/api";
import { RuntimeWorkspace, errorMessage } from "./cli";

/** Run an OmniWM call; on success optionally close Raycast with a HUD, on failure show a toast. */
export async function perform(
  fn: () => Promise<unknown>,
  opts: { success?: string; close?: boolean; failure?: string } = {},
): Promise<boolean> {
  try {
    await fn();
    if (opts.close) {
      if (opts.success) await showHUD(opts.success);
      else await closeMainWindow({ clearRootSearch: true });
      await popToRoot();
    } else if (opts.success) {
      await showToast({ style: Toast.Style.Success, title: opts.success });
    }
    return true;
  } catch (e) {
    await showToast({
      style: Toast.Style.Failure,
      title: opts.failure ?? "OmniWM command failed",
      message: errorMessage(e),
    });
    return false;
  }
}

export function workspaceLabel(w: { rawName: string; displayName?: string }): string {
  return w.displayName && w.displayName !== w.rawName ? `${w.displayName} (#${w.rawName})` : w.rawName;
}

export function WorkspaceSubmenu(props: {
  title: string;
  icon?: Action.Props["icon"];
  workspaces: RuntimeWorkspace[];
  shortcut?: Keyboard.Shortcut;
  exclude?: string;
  onSelect: (w: RuntimeWorkspace) => void;
}) {
  return (
    <ActionPanel.Submenu title={props.title} icon={props.icon ?? Icon.ArrowRight} shortcut={props.shortcut}>
      {props.workspaces
        .filter((w) => w.rawName !== props.exclude)
        .map((w) => (
          <Action
            key={w.id}
            title={workspaceLabel(w)}
            icon={Icon.AppWindowGrid3x3}
            onAction={() => props.onSelect(w)}
          />
        ))}
    </ActionPanel.Submenu>
  );
}

export const SCRATCHPAD_SLOTS = Array.from({ length: 10 }, (_, i) => i + 1);

export function prettify(name: string): string {
  return name
    .split("-")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}
