import { Action, ActionPanel, Color, Icon, List } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { command, shellAction, shellProfile } from "./lib/cli";
import { perform, prettify } from "./lib/actions";

const SHELL_DIR = join(homedir(), ".config/omniwm/shell");

async function dirs(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
}

async function load() {
  const profile = (await shellProfile().catch(() => undefined)) ?? "default";
  const profiles = (await dirs(SHELL_DIR)).filter((d) => existsSync(join(SHELL_DIR, d, "shell.luau")));
  const themeFiles = new Set<string>();
  for (const dir of [join(SHELL_DIR, profile, "themes"), join(SHELL_DIR, "themes")]) {
    try {
      for (const f of await readdir(dir)) if (f.endsWith(".luau")) themeFiles.add(f.replace(/\.luau$/, ""));
    } catch {
      // folder may not exist
    }
  }
  const widgets = new Set([
    ...(await dirs(join(SHELL_DIR, profile, "widgets"))),
    ...(await dirs(join(SHELL_DIR, "widgets"))),
  ]);
  return { profile, profiles, themes: [...themeFiles].sort(), widgets: [...widgets].sort() };
}

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(load, [], {
    failureToastOptions: { title: "Could not read the OmniWM shell folder" },
  });

  const theme = (name: string, title: string, icon: Icon) => (
    <List.Item
      key={name}
      title={title}
      icon={icon}
      keywords={["theme", name]}
      actions={
        <ActionPanel>
          <Action
            title="Apply Theme"
            icon={Icon.Brush}
            onAction={() => perform(() => shellAction("theme", name), { success: `Theme: ${title}` })}
          />
          <Action.ShowInFinder path={join(SHELL_DIR, data?.profile ?? "default", "themes")} />
        </ActionPanel>
      }
    />
  );

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Themes, profiles and widgets…">
      <List.Section title="Themes">
        {theme("native", "Native (macOS accent)", Icon.Desktop)}
        {theme("wallpaper", "From Wallpaper", Icon.Image)}
        {data?.themes.map((t) => theme(t, prettify(t), Icon.Brush))}
      </List.Section>
      <List.Section title="Profiles" subtitle={data ? `active: ${data.profile}` : undefined}>
        {data?.profiles.map((p) => (
          <List.Item
            key={p}
            title={prettify(p)}
            subtitle={p}
            icon={p === data.profile ? { source: Icon.CheckCircle, tintColor: Color.Green } : Icon.Person}
            keywords={["profile"]}
            actions={
              <ActionPanel>
                <Action
                  title="Switch Profile"
                  icon={Icon.Switch}
                  onAction={() =>
                    perform(() => shellAction("profile", p), { success: `Profile: ${p}` }).then(revalidate)
                  }
                />
                <Action.ShowInFinder path={join(SHELL_DIR, p)} />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
      <List.Section title="Bar">
        <List.Item
          title="Toggle Workspace Bar"
          icon={Icon.AppWindowSidebarLeft}
          actions={
            <ActionPanel>
              <Action
                title="Toggle Workspace Bar"
                icon={Icon.Eye}
                onAction={() => perform(() => command("toggle-workspace-bar"), { success: "Toggled workspace bar" })}
              />
            </ActionPanel>
          }
        />
      </List.Section>
      <List.Section title="Widget Popouts">
        {data?.widgets.map((w) => (
          <List.Item
            key={w}
            title={prettify(w)}
            subtitle={w}
            icon={Icon.Window}
            keywords={["widget"]}
            actions={
              <ActionPanel>
                <Action
                  title="Toggle Widget Popout"
                  icon={Icon.Eye}
                  onAction={() => perform(() => shellAction("toggle", w), { close: true })}
                />
                <Action.ShowInFinder path={join(SHELL_DIR, data.profile, "widgets", w)} />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
    </List>
  );
}
