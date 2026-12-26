import {
  Action,
  ActionPanel,
  Icon,
  List,
  Toast,
  closeMainWindow,
  popToRoot,
  showHUD,
  showToast,
  useNavigation,
} from "@raycast/api";
import { useState } from "react";
import { errorMessage } from "../lib/cli";
import { RenameTarget, renameDisplayName } from "../lib/rename";
import { verifyApplied } from "../lib/reload";

/**
 * Rename a workspace: type the new name in the search bar and press Enter.
 * A List is used instead of a Form so that plain Enter submits.
 */
export default function RenameForm(props: {
  target: RenameTarget;
  /** Current label shown in the bar. */
  label: string;
  /** Display name stored in settings.luau, if any. */
  configDisplayName?: string;
  onDone?: () => void;
  /** Root command: close Raycast on success instead of popping back. */
  standalone?: boolean;
}) {
  const { target, label, onDone, standalone } = props;
  const { pop } = useNavigation();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const typed = text.trim();
  const hasCustomName = label !== target.name;

  async function submit(value: string) {
    if (busy) return;
    setBusy(true);
    const toast = await showToast({ style: Toast.Style.Animated, title: "Renaming…" });
    try {
      const { shown, live } = await renameDisplayName(target, value);
      await toast.hide();
      if (standalone) {
        await showHUD(`Renamed to ${shown}`);
        await closeMainWindow({ clearRootSearch: true });
        await popToRoot();
        return;
      }
      pop();
      onDone?.();
      if (live) {
        await showToast({ style: Toast.Style.Success, title: `Renamed to ${shown}` });
      } else {
        await verifyApplied(
          `Renamed to ${shown}`,
          (ws) => ws.some((w) => w.rawName === target.name && w.displayName === shown),
          onDone,
        );
      }
    } catch (e) {
      toast.style = Toast.Style.Failure;
      toast.title = "Could not rename workspace";
      toast.message = errorMessage(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <List
      isLoading={busy}
      navigationTitle={`Rename ${label}`}
      searchBarPlaceholder={`New name for “${label}”, then press Enter`}
      searchText={text}
      onSearchTextChange={setText}
      filtering={false}
    >
      <List.EmptyView
        icon={Icon.Pencil}
        title={`Type a new name for “${label}”`}
        description={`Internal name: ${target.name}. Press Enter to rename.`}
      />
      {typed && (
        <List.Item
          title={`Rename to “${typed}”`}
          subtitle={`was ${label}`}
          icon={Icon.Pencil}
          actions={
            <ActionPanel>
              <Action title="Rename Workspace" icon={Icon.Pencil} onAction={() => submit(typed)} />
            </ActionPanel>
          }
        />
      )}
      {hasCustomName && (
        <List.Item
          title="Clear Display Name"
          subtitle={`show “${target.name}”`}
          icon={Icon.Eraser}
          actions={
            <ActionPanel>
              <Action title="Clear Display Name" icon={Icon.Eraser} onAction={() => submit("")} />
            </ActionPanel>
          }
        />
      )}
    </List>
  );
}
