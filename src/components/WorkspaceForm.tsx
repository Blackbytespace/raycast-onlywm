import { Action, ActionPanel, Form, Icon, Toast, showToast, useNavigation } from "@raycast/api";
import { FormValidation, useCachedPromise, useForm } from "@raycast/utils";
import { listDisplays, renameWorkspace } from "../lib/cli";
import {
  LayoutType,
  MonitorAssignment,
  WorkspaceConfig,
  createWorkspace,
  findRuleReferences,
  nextFreeName,
  readConfig,
  updateWorkspace,
} from "../lib/config";
import { verifyApplied } from "../lib/reload";

interface FormValues {
  name: string;
  displayName: string;
  layoutType: string;
  monitor: string;
}

const DISPLAY_PREFIX = "display:";

function monitorToValue(m: MonitorAssignment | undefined): string {
  if (!m) return "main";
  return m.type === "specificDisplay" ? DISPLAY_PREFIX + m.output.name : m.type;
}

function valueToMonitor(
  value: string,
  displays: { name: string; uuid?: string }[],
  previous?: MonitorAssignment,
): MonitorAssignment {
  if (!value.startsWith(DISPLAY_PREFIX)) return { type: value as "main" | "secondary" | "tertiary" };
  const name = value.slice(DISPLAY_PREFIX.length);
  // Keep the stored output untouched if the display didn't change (e.g. it's disconnected).
  if (previous?.type === "specificDisplay" && previous.output.name === name) return previous;
  const d = displays.find((x) => x.name === name);
  return { type: "specificDisplay", output: d?.uuid ? { displayUUID: d.uuid, name } : { name } };
}

export default function WorkspaceForm(props: {
  workspace?: WorkspaceConfig;
  onDone?: () => void;
  standalone?: boolean;
}) {
  const { workspace, onDone, standalone } = props;
  const editing = !!workspace;
  const { pop } = useNavigation();

  const { data, isLoading, revalidate } = useCachedPromise(async () => {
    const [config, displays] = await Promise.all([readConfig(), listDisplays().catch(() => [])]);
    return { config, displays };
  });
  const existing = data?.config.workspaces ?? [];
  const displays = data?.displays ?? [];

  const currentDisplay =
    workspace?.monitorAssignment?.type === "specificDisplay" ? workspace.monitorAssignment.output.name : undefined;
  const displayNames = displays.map((d) => d.name);
  if (currentDisplay && !displayNames.includes(currentDisplay)) displayNames.push(currentDisplay);

  const { handleSubmit, itemProps, values, reset } = useForm<FormValues>({
    initialValues: {
      name: workspace?.name ?? "",
      displayName: workspace?.displayName ?? "",
      layoutType: workspace?.layoutType ?? "default",
      monitor: monitorToValue(workspace?.monitorAssignment),
    },
    validation: {
      name: (value) => {
        const v = value?.trim();
        if (!v && editing) return "The internal name is required";
        const target = v || nextFreeName(existing);
        if (existing.some((w) => w.name === target && w.id !== workspace?.id)) {
          return `A workspace named "${target}" already exists`;
        }
      },
      layoutType: FormValidation.Required,
      monitor: FormValidation.Required,
    },
    async onSubmit(v) {
      const toast = await showToast({ style: Toast.Style.Animated, title: editing ? "Saving…" : "Creating…" });
      try {
        const loc = await readConfig();
        const name = v.name.trim() || nextFreeName(loc.workspaces);
        const displayName = v.displayName.trim();
        const input = {
          name,
          displayName: displayName || undefined,
          layoutType: v.layoutType as LayoutType,
          monitorAssignment: valueToMonitor(v.monitor, displays, workspace?.monitorAssignment),
        };

        const expectedLabel = displayName || name;
        const applied = (rows: { rawName: string; displayName: string; layout: string }[]) =>
          rows.some(
            (r) =>
              r.rawName === name &&
              r.displayName === expectedLabel &&
              (input.layoutType === "default" || r.layout === input.layoutType),
          );

        if (editing) {
          const oldName = workspace.name;
          const onlyLabel =
            oldName === name &&
            input.layoutType === workspace.layoutType &&
            JSON.stringify(input.monitorAssignment) === JSON.stringify(workspace.monitorAssignment) &&
            (workspace.displayName ?? "") !== displayName;

          await updateWorkspace(workspace.id, input);
          if (onlyLabel) {
            // Apply immediately through the CLI too.
            await renameWorkspace(name, expectedLabel).catch(() => undefined);
          }
          await toast.hide();
          pop();
          onDone?.();
          await verifyApplied(`Updated workspace ${expectedLabel}`, applied, onDone);

          if (oldName !== name) {
            const refs = findRuleReferences(loc.text, oldName);
            if (refs > 0) {
              await showToast({
                style: Toast.Style.Failure,
                title: `${refs} app rule${refs > 1 ? "s" : ""} still point to "${oldName}"`,
                message: "Update them in OmniWM settings.",
              });
            }
          }
        } else {
          await createWorkspace(input);
          await toast.hide();
          if (standalone) {
            reset();
            revalidate();
          } else {
            pop();
          }
          onDone?.();
          await verifyApplied(`Created workspace ${expectedLabel}`, applied, onDone);
        }
      } catch (e) {
        toast.style = Toast.Style.Failure;
        toast.title = editing ? "Could not save workspace" : "Could not create workspace";
        toast.message = e instanceof Error ? e.message : String(e);
      }
    },
  });

  const nameChanged = editing && values.name.trim() !== workspace.name;

  return (
    <Form
      isLoading={isLoading}
      navigationTitle={editing ? `Edit Workspace ${workspace.displayName || workspace.name}` : "Create Workspace"}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title={editing ? "Save Workspace" : "Create Workspace"}
            icon={editing ? Icon.Check : Icon.Plus}
            onSubmit={handleSubmit}
          />
        </ActionPanel>
      }
    >
      <Form.TextField
        title="Display Name"
        placeholder="e.g. Code"
        info="The label shown in the workspace bar. Leave empty to show the internal name."
        {...itemProps.displayName}
      />
      <Form.TextField
        title="Internal Name"
        placeholder={editing ? "" : `${nextFreeName(existing)} (next free number)`}
        info="The workspace key used by switch-workspace hotkeys and app rules (assignToWorkspace). Changing it can break those references."
        {...itemProps.name}
      />
      {nameChanged && (
        <Form.Description
          title="Warning"
          text={`Renaming the internal name from "${workspace.name}" can break hotkeys and app rules that refer to it.`}
        />
      )}
      <Form.Dropdown title="Layout" {...itemProps.layoutType}>
        <Form.Dropdown.Item value="default" title="Default (global setting)" icon={Icon.Gear} />
        <Form.Dropdown.Item value="niri" title="Niri (scrolling columns)" icon={Icon.AppWindowList} />
        <Form.Dropdown.Item value="dwindle" title="Dwindle (binary split)" icon={Icon.AppWindowGrid2x2} />
      </Form.Dropdown>
      <Form.Dropdown title="Monitor" {...itemProps.monitor}>
        <Form.Dropdown.Section title="By role">
          <Form.Dropdown.Item value="main" title="Main" icon={Icon.Monitor} />
          <Form.Dropdown.Item value="secondary" title="Secondary" icon={Icon.Monitor} />
          <Form.Dropdown.Item value="tertiary" title="Tertiary" icon={Icon.Monitor} />
        </Form.Dropdown.Section>
        <Form.Dropdown.Section title="Specific display">
          {displayNames.map((n) => (
            <Form.Dropdown.Item
              key={n}
              value={DISPLAY_PREFIX + n}
              title={displays.some((d) => d.name === n) ? n : `${n} (disconnected)`}
              icon={Icon.Desktop}
            />
          ))}
        </Form.Dropdown.Section>
      </Form.Dropdown>
    </Form>
  );
}
