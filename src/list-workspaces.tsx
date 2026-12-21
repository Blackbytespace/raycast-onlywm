import {
  Action,
  ActionPanel,
  Alert,
  Color,
  Form,
  Icon,
  List,
  Toast,
  closeMainWindow,
  confirmAlert,
  popToRoot,
  showToast,
  useNavigation,
  Keyboard,
} from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import {
  DIRECTIONS,
  RuntimeWorkspace,
  errorMessage,
  focusWorkspace,
  listWorkspaces,
  moveWorkspaceToMonitor,
  renameWorkspace,
} from "./lib/cli";
import {
  WorkspaceConfig,
  deleteWorkspace,
  describeMonitor,
  findRuleReferences,
  readConfig,
  settingsPath,
  updateWorkspace,
} from "./lib/config";
import { restartOmniWM, verifyApplied } from "./lib/reload";
import WorkspaceForm from "./components/WorkspaceForm";

interface Row {
  key: string;
  name: string;
  label: string;
  runtime?: RuntimeWorkspace;
  config?: WorkspaceConfig;
}

interface Data {
  rows: Row[];
  settingsText: string;
  runtimeError?: string;
}

async function load(): Promise<Data> {
  const [runtimeResult, config] = await Promise.all([
    listWorkspaces().then(
      (r) => ({ ok: true as const, value: r }),
      (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }),
    ),
    readConfig(),
  ]);
  const runtime = runtimeResult.ok ? runtimeResult.value : [];
  const byName = new Map(runtime.map((r) => [r.rawName, r]));
  const rows: Row[] = config.workspaces.map((c) => {
    const r = byName.get(c.name);
    byName.delete(c.name);
    return { key: c.id, name: c.name, label: r?.displayName || c.displayName || c.name, runtime: r, config: c };
  });
  for (const r of byName.values()) {
    rows.push({ key: r.id, name: r.rawName, label: r.displayName || r.rawName, runtime: r });
  }
  return { rows, settingsText: config.text, runtimeError: runtimeResult.ok ? undefined : runtimeResult.error };
}

function windowCount(r?: RuntimeWorkspace): string {
  const n = r?.counts.total ?? 0;
  return `${n} window${n === 1 ? "" : "s"}`;
}

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(load, [], {
    failureToastOptions: { title: "Could not load workspaces" },
  });

  const rows = data?.rows ?? [];
  const sections = new Map<string, Row[]>();
  for (const row of rows) {
    const section = row.runtime?.display?.name ?? "Not applied";
    if (!sections.has(section)) sections.set(section, []);
    sections.get(section)!.push(row);
  }

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search workspaces…">
      {data?.runtimeError && (
        <List.EmptyView icon={Icon.Warning} title="OmniWM is not reachable" description={data.runtimeError} />
      )}
      {[...sections.entries()].map(([section, items]) => (
        <List.Section key={section} title={section} subtitle={`${items.length}`}>
          {items.map((row) => (
            <WorkspaceItem key={row.key} row={row} data={data!} revalidate={revalidate} />
          ))}
        </List.Section>
      ))}
    </List>
  );
}

function WorkspaceItem(props: { row: Row; data: Data; revalidate: () => void }) {
  const { row, data, revalidate } = props;
  const { runtime: r, config: c } = row;

  const accessories: List.Item.Accessory[] = [];
  if (!r)
    accessories.push({ tag: { value: "not applied", color: Color.Orange }, tooltip: "In settings.luau but not live" });
  if (!c)
    accessories.push({
      tag: { value: "not in config", color: Color.Orange },
      tooltip: "Live but not in settings.luau",
    });
  if (r?.isCurrent) accessories.push({ tag: { value: "current", color: Color.Green } });
  else if (r?.isVisible) accessories.push({ tag: { value: "visible", color: Color.Blue } });
  if (c)
    accessories.push({ icon: Icon.Monitor, text: describeMonitor(c.monitorAssignment), tooltip: "Monitor assignment" });
  const layout = c?.layoutType && c.layoutType !== "default" ? c.layoutType : (r?.layout ?? "default");
  accessories.push({ tag: layout, tooltip: c?.layoutType === "default" ? "Layout (global default)" : "Layout" });
  if (r) accessories.push({ icon: Icon.AppWindow, text: windowCount(r), tooltip: windowCount(r) });

  async function switchTo() {
    try {
      await focusWorkspace(row.name);
      await closeMainWindow({ clearRootSearch: true });
      await popToRoot();
    } catch (e) {
      await showToast({ style: Toast.Style.Failure, title: "Could not switch workspace", message: String(e) });
    }
  }

  async function moveToMonitor(dir: string, force: boolean) {
    try {
      await moveWorkspaceToMonitor(row.name, dir, force);
      await showToast({ style: Toast.Style.Success, title: `Moved ${row.label} ${dir}` });
      revalidate();
    } catch (e) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Could not move workspace",
        message: force ? errorMessage(e) : `${errorMessage(e)} — try the Force variant if it is assigned to a display.`,
      });
    }
  }

  async function remove() {
    if (!c) return;
    const refs = findRuleReferences(data.settingsText, row.name);
    const warnings = [
      r && r.counts.total > 0 ? `It holds ${windowCount(r)}, which OmniWM will move elsewhere.` : "",
      refs > 0 ? `${refs} app rule${refs > 1 ? "s" : ""} assign windows to it.` : "",
      "A backup is saved to settings.luau.bak.",
    ].filter(Boolean);
    const ok = await confirmAlert({
      title: `Delete workspace "${row.label}"?`,
      message: warnings.join("\n"),
      icon: Icon.Trash,
      primaryAction: { title: "Delete", style: Alert.ActionStyle.Destructive },
    });
    if (!ok) return;
    try {
      await deleteWorkspace(c.id);
      revalidate();
      await verifyApplied(
        `Deleted workspace ${row.label}`,
        (ws) => !ws.some((w) => w.rawName === row.name),
        revalidate,
      );
      revalidate();
    } catch (e) {
      await showToast({
        style: Toast.Style.Failure,
        title: "Could not delete workspace",
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return (
    <List.Item
      title={row.label}
      subtitle={row.label !== row.name ? `#${row.name}` : undefined}
      keywords={[row.name, row.label]}
      icon={r?.isCurrent ? { source: Icon.CircleFilled, tintColor: Color.Green } : Icon.Circle}
      accessories={accessories}
      actions={
        <ActionPanel>
          <ActionPanel.Section>
            {r && <Action title="Switch to Workspace" icon={Icon.ArrowRight} onAction={switchTo} />}
            <Action.Push
              title="Rename Workspace"
              icon={Icon.Pencil}
              shortcut={Keyboard.Shortcut.Common.Refresh}
              target={<RenameForm row={row} onDone={revalidate} />}
            />
            {c && (
              <Action.Push
                title="Edit Workspace"
                icon={Icon.Gear}
                shortcut={Keyboard.Shortcut.Common.Edit}
                target={<WorkspaceForm workspace={c} onDone={revalidate} />}
              />
            )}
            <Action.Push
              title="Create Workspace"
              icon={Icon.Plus}
              shortcut={Keyboard.Shortcut.Common.New}
              target={<WorkspaceForm onDone={revalidate} />}
            />
            {r && (
              <ActionPanel.Submenu
                title="Move to Monitor"
                icon={Icon.Monitor}
                shortcut={{ modifiers: ["cmd"], key: "m" }}
              >
                <ActionPanel.Section title="Respect assignment">
                  {DIRECTIONS.map((dir) => (
                    <Action key={dir} title={capitalize(dir)} onAction={() => moveToMonitor(dir, false)} />
                  ))}
                </ActionPanel.Section>
                <ActionPanel.Section title="Override assignment temporarily">
                  {DIRECTIONS.map((dir) => (
                    <Action key={dir} title={`${capitalize(dir)} (Force)`} onAction={() => moveToMonitor(dir, true)} />
                  ))}
                </ActionPanel.Section>
              </ActionPanel.Submenu>
            )}
          </ActionPanel.Section>
          <ActionPanel.Section>
            {c && (
              <Action
                title="Delete Workspace"
                icon={Icon.Trash}
                style={Action.Style.Destructive}
                shortcut={{ modifiers: ["ctrl"], key: "x" }}
                onAction={remove}
              />
            )}
          </ActionPanel.Section>
          <ActionPanel.Section>
            <Action.CopyToClipboard
              title="Copy Internal Name"
              content={row.name}
              shortcut={Keyboard.Shortcut.Common.Copy}
            />
            <Action.Open title="Open Settings.luau" target={settingsPath()} icon={Icon.Document} />
            <Action
              title="Refresh"
              icon={Icon.ArrowClockwise}
              shortcut={{ modifiers: ["cmd", "shift"], key: "r" }}
              onAction={revalidate}
            />
            <Action
              title="Restart OmniWM"
              icon={Icon.RotateClockwise}
              onAction={async () => {
                await restartOmniWM();
                revalidate();
              }}
            />
          </ActionPanel.Section>
        </ActionPanel>
      }
    />
  );
}

function RenameForm(props: { row: Row; onDone: () => void }) {
  const { row, onDone } = props;
  const { pop } = useNavigation();

  async function submit(values: { displayName: string }) {
    const label = values.displayName.trim();
    const toast = await showToast({ style: Toast.Style.Animated, title: "Renaming…" });
    try {
      const target = label || row.name;
      let cliOk = false;
      if (row.runtime) {
        await renameWorkspace(row.name, target);
        cliOk = true;
      }
      // Make sure the new name is saved in settings.luau even if the CLI change isn't saved there.
      if (row.config) {
        const fresh = (await readConfig()).workspaces.find((w) => w.id === row.config!.id);
        if (fresh && (fresh.displayName ?? "") !== label) {
          await updateWorkspace(fresh.id, { displayName: label });
        }
      }
      await toast.hide();
      pop();
      onDone();
      if (cliOk) {
        await showToast({ style: Toast.Style.Success, title: `Renamed to ${target}` });
      } else {
        await verifyApplied(
          `Renamed to ${target}`,
          (ws) => ws.some((w) => w.rawName === row.name && w.displayName === target),
          onDone,
        );
      }
    } catch (e) {
      toast.style = Toast.Style.Failure;
      toast.title = "Could not rename workspace";
      toast.message = e instanceof Error ? e.message : String(e);
    }
  }

  return (
    <Form
      navigationTitle={`Rename ${row.label}`}
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Rename Workspace" icon={Icon.Pencil} onSubmit={submit} />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="displayName"
        title="Display Name"
        placeholder={row.name}
        defaultValue={row.config?.displayName ?? (row.label !== row.name ? row.label : "")}
        info="The label shown in the workspace bar. Leave empty to show the internal name."
        autoFocus
      />
      <Form.Description title="Internal Name" text={`${row.name} (use Edit Workspace to change it)`} />
    </Form>
  );
}

function capitalize(s: string): string {
  return s[0].toUpperCase() + s.slice(1);
}
