import {
  Action,
  ActionPanel,
  Form,
  Icon,
  Toast,
  closeMainWindow,
  popToRoot,
  showHUD,
  showToast,
  useNavigation,
} from "@raycast/api";
import { errorMessage } from "../lib/cli";
import { RenameTarget, renameDisplayName } from "../lib/rename";
import { verifyApplied } from "../lib/reload";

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
  const { target, label, configDisplayName, onDone, standalone } = props;
  const { pop } = useNavigation();

  async function submit(values: { displayName: string }) {
    const toast = await showToast({ style: Toast.Style.Animated, title: "Renaming…" });
    try {
      const { shown, live } = await renameDisplayName(target, values.displayName);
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
    }
  }

  return (
    <Form
      navigationTitle={`Rename ${label}`}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Rename Workspace" icon={Icon.Pencil} onSubmit={submit} />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="displayName"
        title="Display Name"
        placeholder={target.name}
        defaultValue={configDisplayName ?? (label !== target.name ? label : "")}
        info="The label shown in the workspace bar. Leave empty to show the internal name."
        autoFocus
      />
      <Form.Description title="Internal Name" text={`${target.name} (use Edit Workspace to change it)`} />
    </Form>
  );
}
