import {
  Action,
  ActionPanel,
  Alert,
  Color,
  Form,
  Icon,
  Keyboard,
  List,
  Toast,
  confirmAlert,
  showToast,
  useNavigation,
} from "@raycast/api";
import { FormValidation, useCachedPromise, useForm } from "@raycast/utils";
import { AppRule, RuntimeWindow, errorMessage, focusedWindow, listRules, listWorkspaces, ruleAction } from "./lib/cli";
import { appIcon, appNames, appPaths } from "./lib/apps";
import { perform } from "./lib/actions";

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(
    async () => {
      const [rules, paths, names, focused] = await Promise.all([listRules(), appPaths(), appNames(), focusedWindow()]);
      return { rules, paths, names, focused };
    },
    [],
    { failureToastOptions: { title: "Could not load app rules" } },
  );

  const createActions = (
    <>
      <Action.Push
        title="Create Rule"
        icon={Icon.Plus}
        shortcut={Keyboard.Shortcut.Common.New}
        target={<RuleForm onDone={revalidate} />}
      />
      {data?.focused?.app.bundleId && (
        <Action.Push
          title={`Create Rule for ${data.focused.app.name ?? data.focused.app.bundleId}`}
          icon={Icon.AppWindow}
          shortcut={{ modifiers: ["cmd", "shift"], key: "n" }}
          target={<RuleForm onDone={revalidate} focused={data.focused} />}
        />
      )}
    </>
  );

  const rules = data?.rules ?? [];

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder="Search app rules…"
      actions={<ActionPanel>{createActions}</ActionPanel>}
    >
      <List.EmptyView
        icon={Icon.List}
        title="No app rules"
        description="Press ⌘N to create one."
        actions={<ActionPanel>{createActions}</ActionPanel>}
      />
      {rules.map((r, i) => {
        const appName = data?.names.get(r.bundleId) ?? r.bundleId;
        const accessories: List.Item.Accessory[] = [];
        if (!r.isValid) {
          accessories.push({
            tag: { value: "invalid", color: Color.Red },
            tooltip: [r.invalidRegexMessage, ...r.validationMessages].filter(Boolean).join("\n"),
          });
        }
        if (r.layout !== "auto")
          accessories.push({ tag: { value: r.layout, color: r.layout === "float" ? Color.Blue : Color.Purple } });
        if (r.assignToWorkspace) {
          accessories.push({
            icon: Icon.AppWindowGrid3x3,
            text: r.assignToWorkspace,
            tooltip: r.assignToWorkspaceForAllWindows ? "Assigned (all windows)" : "Assigned (first window)",
          });
        }
        if (r.scratchpad) accessories.push({ icon: Icon.Tray, text: String(r.scratchpad), tooltip: "Scratchpad" });
        if (r.minWidth || r.minHeight)
          accessories.push({
            icon: Icon.Maximize,
            text: `${r.minWidth ?? "–"}×${r.minHeight ?? "–"}`,
            tooltip: "Minimum size",
          });
        if (r.exemptFromInactiveDimming) accessories.push({ icon: Icon.Sun, tooltip: "Exempt from inactive dimming" });
        accessories.push({ text: `#${r.position}`, tooltip: "Position (first match wins by specificity)" });

        const matchers = [
          r.appNameSubstring && `name ⊃ "${r.appNameSubstring}"`,
          r.titleSubstring && `title ⊃ "${r.titleSubstring}"`,
          r.titleRegex && `title ~ /${r.titleRegex}/`,
          r.axRole && `role ${r.axRole}`,
          r.axSubrole && `subrole ${r.axSubrole}`,
        ].filter(Boolean);

        return (
          <List.Item
            key={r.id}
            title={appName}
            subtitle={matchers.length ? matchers.join(", ") : r.bundleId}
            icon={appIcon(data?.paths, r.bundleId)}
            keywords={[r.bundleId, r.assignToWorkspace ?? "", r.layout]}
            accessories={accessories}
            actions={
              <ActionPanel>
                <ActionPanel.Section>
                  <Action.Push
                    title="Edit Rule"
                    icon={Icon.Pencil}
                    target={<RuleForm rule={r} onDone={revalidate} />}
                  />
                  {createActions}
                  <Action
                    title="Apply Rules to Focused Window"
                    icon={Icon.Wand}
                    shortcut={{ modifiers: ["cmd", "shift"], key: "a" }}
                    onAction={() => perform(() => ruleAction(["apply", "--focused"]), { success: "Rules applied" })}
                  />
                </ActionPanel.Section>
                <ActionPanel.Section>
                  {i > 0 && (
                    <Action
                      title="Move up"
                      icon={Icon.ArrowUp}
                      shortcut={Keyboard.Shortcut.Common.MoveUp}
                      onAction={() =>
                        perform(() => ruleAction(["move", r.id, String(r.position - 1)])).then(revalidate)
                      }
                    />
                  )}
                  {i < rules.length - 1 && (
                    <Action
                      title="Move Down"
                      icon={Icon.ArrowDown}
                      shortcut={Keyboard.Shortcut.Common.MoveDown}
                      onAction={() =>
                        perform(() => ruleAction(["move", r.id, String(r.position + 1)])).then(revalidate)
                      }
                    />
                  )}
                  <Action
                    title="Delete Rule"
                    icon={Icon.Trash}
                    style={Action.Style.Destructive}
                    shortcut={Keyboard.Shortcut.Common.Remove}
                    onAction={async () => {
                      if (
                        await confirmAlert({
                          title: `Delete the rule for ${appName}?`,
                          primaryAction: { title: "Delete", style: Alert.ActionStyle.Destructive },
                        })
                      ) {
                        await perform(() => ruleAction(["remove", r.id]), { success: "Rule deleted" });
                        revalidate();
                      }
                    }}
                  />
                </ActionPanel.Section>
                <ActionPanel.Section>
                  <Action.CopyToClipboard title="Copy Bundle ID" content={r.bundleId} />
                  <Action
                    title="Refresh"
                    icon={Icon.ArrowClockwise}
                    shortcut={Keyboard.Shortcut.Common.Refresh}
                    onAction={revalidate}
                  />
                </ActionPanel.Section>
              </ActionPanel>
            }
          />
        );
      })}
    </List>
  );
}

interface RuleValues {
  bundleId: string;
  appNameSubstring: string;
  titleSubstring: string;
  titleRegex: string;
  axRole: string;
  axSubrole: string;
  layout: string;
  assignToWorkspace: string;
  assignToWorkspaceForAllWindows: boolean;
  scratchpad: string;
  initialContainerPrimarySpan: string;
  minWidth: string;
  minHeight: string;
  borderPlacement: string;
  exemptFromInactiveDimming: boolean;
}

function toFlags(v: RuleValues): string[] {
  const flags: string[] = ["--bundle-id", v.bundleId.trim()];
  const text: [keyof RuleValues, string][] = [
    ["appNameSubstring", "--app-name-substring"],
    ["titleSubstring", "--title-substring"],
    ["titleRegex", "--title-regex"],
    ["axRole", "--ax-role"],
    ["axSubrole", "--ax-subrole"],
    ["initialContainerPrimarySpan", "--initial-container-primary-span"],
    ["minWidth", "--min-width"],
    ["minHeight", "--min-height"],
  ];
  for (const [key, flag] of text) {
    const val = String(v[key] ?? "").trim();
    if (val) flags.push(flag, val);
  }
  if (v.layout && v.layout !== "auto") flags.push("--layout", v.layout);
  if (v.assignToWorkspace) {
    flags.push("--assign-to-workspace", v.assignToWorkspace);
    if (v.assignToWorkspaceForAllWindows) flags.push("--assign-to-workspace-for-all-windows");
  }
  if (v.scratchpad) flags.push("--scratchpad", v.scratchpad);
  if (v.borderPlacement) flags.push("--border-placement", v.borderPlacement);
  if (v.exemptFromInactiveDimming) flags.push("--exempt-from-inactive-dimming");
  return flags;
}

const isNumber = (min: number, max?: number) => (value?: string) => {
  const v = value?.trim();
  if (!v) return;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || (max !== undefined && n > max)) {
    return max !== undefined ? `Must be between ${min} and ${max}` : `Must be a number ≥ ${min}`;
  }
};

function RuleForm(props: { rule?: AppRule; focused?: RuntimeWindow; onDone: () => void }) {
  const { rule, focused, onDone } = props;
  const { pop } = useNavigation();
  const { data: workspaces } = useCachedPromise(listWorkspaces);
  const str = (n?: number) => (n === undefined ? "" : String(n));

  const { handleSubmit, itemProps, values } = useForm<RuleValues>({
    initialValues: {
      bundleId: rule?.bundleId ?? focused?.app.bundleId ?? "",
      appNameSubstring: rule?.appNameSubstring ?? "",
      titleSubstring: rule?.titleSubstring ?? "",
      titleRegex: rule?.titleRegex ?? "",
      axRole: rule?.axRole ?? "",
      axSubrole: rule?.axSubrole ?? "",
      layout: rule?.layout ?? "auto",
      assignToWorkspace: rule?.assignToWorkspace ?? "",
      assignToWorkspaceForAllWindows: rule?.assignToWorkspaceForAllWindows ?? false,
      scratchpad: str(rule?.scratchpad),
      initialContainerPrimarySpan: str(rule?.initialContainerPrimarySpan),
      minWidth: str(rule?.minWidth),
      minHeight: str(rule?.minHeight),
      borderPlacement: rule?.borderPlacement ?? "",
      exemptFromInactiveDimming: rule?.exemptFromInactiveDimming ?? false,
    },
    validation: {
      bundleId: FormValidation.Required,
      minWidth: isNumber(0),
      minHeight: isNumber(0),
      initialContainerPrimarySpan: isNumber(0.05, 1),
      scratchpad: (v) => {
        if (v && values.assignToWorkspace) return "A scratchpad rule cannot also assign a workspace";
        if (v && values.layout === "tile") return "A scratchpad rule cannot use the tile layout";
      },
    },
    async onSubmit(v) {
      const flags = toFlags(v);
      const toast = await showToast({ style: Toast.Style.Animated, title: rule ? "Saving rule…" : "Creating rule…" });
      try {
        await ruleAction(rule ? ["replace", rule.id, ...flags] : ["add", ...flags]);
        toast.style = Toast.Style.Success;
        toast.title = rule ? "Rule saved" : "Rule created";
        pop();
        onDone();
      } catch (e) {
        toast.style = Toast.Style.Failure;
        toast.title = "Could not save rule";
        toast.message = errorMessage(e);
      }
    },
  });

  return (
    <Form
      navigationTitle={rule ? "Edit App Rule" : "Create App Rule"}
      actions={
        <ActionPanel>
          <Action.SubmitForm title={rule ? "Save Rule" : "Create Rule"} icon={Icon.Check} onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.Description text="Match" />
      <Form.TextField title="Bundle ID" placeholder="com.example.App" {...itemProps.bundleId} />
      <Form.TextField title="App Name Contains" placeholder="optional" {...itemProps.appNameSubstring} />
      <Form.TextField title="Title Contains" placeholder="optional" {...itemProps.titleSubstring} />
      <Form.TextField title="Title Regex" placeholder="optional" {...itemProps.titleRegex} />
      <Form.TextField title="AX Role" placeholder="optional, e.g. AXWindow" {...itemProps.axRole} />
      <Form.TextField title="AX Subrole" placeholder="optional, e.g. AXDialog" {...itemProps.axSubrole} />
      <Form.Separator />
      <Form.Description text="Actions" />
      <Form.Dropdown title="Layout" {...itemProps.layout}>
        <Form.Dropdown.Item value="auto" title="Auto" icon={Icon.Wand} />
        <Form.Dropdown.Item value="tile" title="Tile" icon={Icon.AppWindowGrid2x2} />
        <Form.Dropdown.Item value="float" title="Float" icon={Icon.Layers} />
      </Form.Dropdown>
      <Form.Dropdown title="Assign to Workspace" {...itemProps.assignToWorkspace}>
        <Form.Dropdown.Item value="" title="None" />
        {rule?.assignToWorkspace && !workspaces?.some((w) => w.rawName === rule.assignToWorkspace) && (
          <Form.Dropdown.Item value={rule.assignToWorkspace} title={`${rule.assignToWorkspace} (unknown)`} />
        )}
        {(workspaces ?? []).map((w) => (
          <Form.Dropdown.Item
            key={w.id}
            value={w.rawName}
            title={w.displayName && w.displayName !== w.rawName ? `${w.displayName} (#${w.rawName})` : w.rawName}
          />
        ))}
      </Form.Dropdown>
      {values.assignToWorkspace && (
        <Form.Checkbox
          label="Apply to every new window, not just the first"
          {...itemProps.assignToWorkspaceForAllWindows}
        />
      )}
      <Form.Dropdown title="Scratchpad" {...itemProps.scratchpad}>
        <Form.Dropdown.Item value="" title="None" />
        {Array.from({ length: 10 }, (_, i) => (
          <Form.Dropdown.Item key={i} value={String(i + 1)} title={`Scratchpad ${i + 1}`} />
        ))}
      </Form.Dropdown>
      <Form.TextField
        title="Initial Column Width"
        placeholder="0.05 – 1.0 (Niri)"
        {...itemProps.initialContainerPrimarySpan}
      />
      <Form.TextField title="Min Width" placeholder="points" {...itemProps.minWidth} />
      <Form.TextField title="Min Height" placeholder="points" {...itemProps.minHeight} />
      <Form.Dropdown title="Border Placement" {...itemProps.borderPlacement}>
        <Form.Dropdown.Item value="" title="Global setting" />
        <Form.Dropdown.Item value="above" title="Above window" />
        <Form.Dropdown.Item value="below" title="Below window" />
      </Form.Dropdown>
      <Form.Checkbox label="Exempt from inactive dimming" {...itemProps.exemptFromInactiveDimming} />
    </Form>
  );
}
