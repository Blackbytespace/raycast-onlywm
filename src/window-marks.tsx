import { Action, ActionPanel, Form, Icon, List, useNavigation, Keyboard } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { focusedWindow, listMarks, markAction } from "./lib/cli";
import { appIcon, appPaths } from "./lib/apps";
import { perform } from "./lib/actions";

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(
    async () => {
      const [marks, paths] = await Promise.all([listMarks(), appPaths()]);
      return { marks, paths };
    },
    [],
    { failureToastOptions: { title: "Could not load marks" } },
  );

  const markFocused = (
    <Action.Push
      title="Mark Focused Window…"
      icon={Icon.Plus}
      shortcut={Keyboard.Shortcut.Common.New}
      target={<SetMarkForm onDone={revalidate} />}
    />
  );

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search marks…" actions={<ActionPanel>{markFocused}</ActionPanel>}>
      <List.EmptyView
        icon={Icon.Bookmark}
        title="No window marks"
        description="Press ⌘N to mark the focused window. Marks are lost when OmniWM restarts."
      />
      {data?.marks.map((m) => (
        <List.Item
          key={m.name}
          title={m.name}
          subtitle={m.title}
          icon={appIcon(data.paths, m.app?.bundleId)}
          keywords={[m.app?.name ?? "", m.title ?? ""]}
          accessories={[{ text: m.app?.name }, { icon: Icon.AppWindowGrid3x3, text: m.workspace?.displayName }]}
          actions={
            <ActionPanel>
              <Action
                title="Focus Marked Window"
                icon={Icon.Eye}
                onAction={() => perform(() => markAction("focus", m.name), { close: true })}
              />
              <Action
                title="Summon Marked Window"
                icon={Icon.ArrowRightCircle}
                shortcut={Keyboard.Shortcut.Common.Save}
                onAction={() => perform(() => markAction("summon", m.name), { close: true })}
              />
              {markFocused}
              <Action
                title="Remove Mark"
                icon={Icon.Trash}
                style={Action.Style.Destructive}
                shortcut={{ modifiers: ["ctrl"], key: "x" }}
                onAction={() =>
                  perform(() => markAction("remove", m.name), { success: `Removed mark "${m.name}"` }).then(revalidate)
                }
              />
              <Action.CreateQuicklink
                title="Create Quicklink to Focus Mark"
                quicklink={{
                  name: `Focus mark ${m.name}`,
                  link: `raycast://extensions/olivier/omniwm-workspaces/focus-mark?arguments=${encodeURIComponent(JSON.stringify({ mark: m.name }))}`,
                }}
              />
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

function SetMarkForm(props: { onDone: () => void }) {
  const { pop } = useNavigation();
  const { data: win, isLoading } = useCachedPromise(focusedWindow);
  return (
    <Form
      isLoading={isLoading}
      navigationTitle="Mark Focused Window"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Set Mark"
            icon={Icon.Bookmark}
            onSubmit={async (v: { name: string }) => {
              const name = v.name.trim();
              if (!name) return;
              if (await perform(() => markAction("set", name), { success: `Marked as "${name}"` })) {
                pop();
                props.onDone();
              }
            }}
          />
        </ActionPanel>
      }
    >
      <Form.Description
        title="Window"
        text={win ? `${win.app.name ?? ""} — ${win.title ?? ""}` : "No focused window"}
      />
      <Form.TextField id="name" title="Mark Name" placeholder="e.g. editor" autoFocus />
    </Form>
  );
}
