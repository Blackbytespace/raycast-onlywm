import { Action, ActionPanel, Color, Form, Icon, Keyboard, List, Toast, showToast, useNavigation } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { CapabilityCommand, RuntimeWorkspace, command, getCapabilities, listWorkspaces } from "./lib/cli";
import { Favorite, addFavorite, loadFavorites, moveFavorite, removeFavorite, sameArgv } from "./lib/favorites";
import { perform, prettify } from "./lib/actions";

interface ArgSlot {
  kind: string;
  summary: string;
  /** Fixed choices parsed from `<a|b|c>`, if any. */
  choices?: string[];
  placeholder: string;
}

/** Parse `command switch-workspace anywhere <number>` into fixed words + argument slots, in order. */
function parsePath(c: CapabilityCommand): { tokens: ({ word: string } | { slot: ArgSlot })[]; slots: ArgSlot[] } {
  const parts = c.path.replace(/^command\s+/, "").split(/\s+/);
  const tokens: ({ word: string } | { slot: ArgSlot })[] = [];
  const slots: ArgSlot[] = [];
  let argIndex = 0;
  for (const p of parts) {
    const m = /^<(.+)>$/.exec(p);
    if (!m) {
      tokens.push({ word: p });
      continue;
    }
    const meta = c.arguments[argIndex++] ?? { kind: "text", summary: "" };
    const inner = m[1];
    const slot: ArgSlot = {
      kind: meta.kind,
      summary: meta.summary,
      placeholder: inner,
      choices: inner.includes("|") ? inner.split("|") : undefined,
    };
    tokens.push({ slot });
    slots.push(slot);
  }
  return { tokens, slots };
}

function favoriteTitle(c: CapabilityCommand, argv: string[]): string {
  const { slots } = parsePath(c);
  if (!slots.length) return prettify(c.name);
  const values = argv.slice(argv.length - slots.length);
  return `${prettify(c.name)}: ${values.join(" ")}`;
}

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(
    async () => {
      const [caps, favorites] = await Promise.all([getCapabilities(), loadFavorites()]);
      return { commands: caps.commands, favorites };
    },
    [],
    { failureToastOptions: { title: "Could not load OmniWM commands" } },
  );

  const commands = data?.commands ?? [];
  const favorites = data?.favorites ?? [];

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search OmniWM commands…">
      <List.Section title="Favorites">
        {favorites.map((f, i) => (
          <List.Item
            key={f.argv.join(" ")}
            title={f.title}
            subtitle={f.argv.join(" ")}
            icon={{ source: Icon.Star, tintColor: Color.Yellow }}
            keywords={f.argv}
            actions={
              <ActionPanel>
                <Action
                  title="Run Command"
                  icon={Icon.Play}
                  onAction={() => perform(() => command(...f.argv), { close: true })}
                />
                <Action
                  title="Run and Keep Open"
                  icon={Icon.PlayFilled}
                  shortcut={{ modifiers: ["cmd"], key: "return" }}
                  onAction={() => perform(() => command(...f.argv), { success: f.title })}
                />
                <Action
                  title="Remove from Favorites"
                  icon={Icon.StarDisabled}
                  shortcut={{ modifiers: ["cmd", "shift"], key: "f" }}
                  onAction={() => removeFavorite(f.argv).then(revalidate)}
                />
                {i > 0 && (
                  <Action
                    title="Move up"
                    icon={Icon.ArrowUp}
                    shortcut={Keyboard.Shortcut.Common.MoveUp}
                    onAction={() => moveFavorite(f.argv, -1).then(revalidate)}
                  />
                )}
                {i < favorites.length - 1 && (
                  <Action
                    title="Move Down"
                    icon={Icon.ArrowDown}
                    shortcut={Keyboard.Shortcut.Common.MoveDown}
                    onAction={() => moveFavorite(f.argv, 1).then(revalidate)}
                  />
                )}
                <QuicklinkAction argv={f.argv} title={f.title} />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
      <List.Section title="All Commands" subtitle={`${commands.length}`}>
        {commands.map((c) => (
          <CommandItem key={c.path} c={c} favorites={favorites} revalidate={revalidate} />
        ))}
      </List.Section>
    </List>
  );
}

function QuicklinkAction(props: { argv: string[]; title: string }) {
  return (
    <Action.CreateQuicklink
      title="Create Quicklink"
      quicklink={{
        name: `OmniWM: ${props.title}`,
        link: `raycast://extensions/olivier/omniwm-workspaces/run-omniwm-command?arguments=${encodeURIComponent(
          JSON.stringify({ command: props.argv.join(" ") }),
        )}`,
      }}
    />
  );
}

function CommandItem(props: { c: CapabilityCommand; favorites: Favorite[]; revalidate: () => void }) {
  const { c, favorites, revalidate } = props;
  const { slots } = parsePath(c);
  const hasArgs = slots.length > 0;
  const isFavorite = !hasArgs && favorites.some((f) => sameArgv(f.argv, c.commandWords));
  const accessories: List.Item.Accessory[] = [];
  if (isFavorite) accessories.push({ icon: { source: Icon.Star, tintColor: Color.Yellow } });
  if (c.layoutCompatibility !== "shared") accessories.push({ tag: c.layoutCompatibility });
  if (hasArgs) accessories.push({ text: slots.map((s) => `<${s.placeholder}>`).join(" ") });

  return (
    <List.Item
      title={prettify(c.name)}
      subtitle={c.summary}
      icon={hasArgs ? Icon.Terminal : Icon.Bolt}
      keywords={[c.name, ...c.commandWords, c.path]}
      accessories={accessories}
      actions={
        <ActionPanel>
          {hasArgs ? (
            <Action.Push
              title="Run with Arguments…"
              icon={Icon.Play}
              target={<ArgsForm c={c} onFavorite={revalidate} />}
            />
          ) : (
            <>
              <Action
                title="Run Command"
                icon={Icon.Play}
                onAction={() => perform(() => command(...c.commandWords), { close: true })}
              />
              <Action
                title="Run and Keep Open"
                icon={Icon.PlayFilled}
                shortcut={{ modifiers: ["cmd"], key: "return" }}
                onAction={() => perform(() => command(...c.commandWords), { success: prettify(c.name) })}
              />
              {isFavorite ? (
                <Action
                  title="Remove from Favorites"
                  icon={Icon.StarDisabled}
                  shortcut={{ modifiers: ["cmd", "shift"], key: "f" }}
                  onAction={() => removeFavorite(c.commandWords).then(revalidate)}
                />
              ) : (
                <Action
                  title="Add to Favorites"
                  icon={Icon.Star}
                  shortcut={{ modifiers: ["cmd", "shift"], key: "f" }}
                  onAction={() => addFavorite({ argv: c.commandWords, title: prettify(c.name) }).then(revalidate)}
                />
              )}
              <QuicklinkAction argv={c.commandWords} title={prettify(c.name)} />
            </>
          )}
          <Action.CopyToClipboard title="Copy CLI Syntax" content={`omniwmctl ${c.path}`} />
        </ActionPanel>
      }
    />
  );
}

function ArgsForm(props: { c: CapabilityCommand; onFavorite: () => void }) {
  const { c } = props;
  const { pop } = useNavigation();
  const { tokens, slots } = parsePath(c);
  const needsWorkspaces = slots.some((s) => s.kind === "workspace-number");
  const { data: workspaces } = useCachedPromise(async () => (needsWorkspaces ? listWorkspaces() : []), []);

  function argv(values: Record<string, string>): string[] {
    let i = 0;
    return tokens.map((t) => ("word" in t ? t.word : (values[`arg${i++}`] ?? "").trim()));
  }

  async function submit(values: Record<string, string>, favorite: boolean) {
    const words = argv(values);
    if (words.some((w) => !w)) {
      await showToast({ style: Toast.Style.Failure, title: "Fill in every argument" });
      return;
    }
    if (favorite) {
      await addFavorite({ argv: words, title: favoriteTitle(c, words) });
      props.onFavorite();
      await showToast({ style: Toast.Style.Success, title: "Added to favorites" });
      pop();
      return;
    }
    await perform(() => command(...words), { close: true });
  }

  return (
    <Form
      navigationTitle={prettify(c.name)}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Run Command"
            icon={Icon.Play}
            onSubmit={(v) => submit(v as Record<string, string>, false)}
          />
          <Action.SubmitForm
            title="Save as Favorite"
            icon={Icon.Star}
            shortcut={{ modifiers: ["cmd", "shift"], key: "f" }}
            onSubmit={(v) => submit(v as Record<string, string>, true)}
          />
        </ActionPanel>
      }
    >
      <Form.Description title="Command" text={c.summary} />
      {slots.map((s, i) => (
        <ArgField key={i} id={`arg${i}`} slot={s} workspaces={workspaces ?? []} autoFocus={i === 0} />
      ))}
    </Form>
  );
}

function ArgField(props: { id: string; slot: ArgSlot; workspaces: RuntimeWorkspace[]; autoFocus: boolean }) {
  const { id, slot, workspaces } = props;
  const title = prettify(slot.kind);
  if (slot.choices) {
    return (
      <Form.Dropdown id={id} title={title} info={slot.summary} autoFocus={props.autoFocus}>
        {slot.choices.map((ch) => (
          <Form.Dropdown.Item key={ch} value={ch} title={prettify(ch)} />
        ))}
      </Form.Dropdown>
    );
  }
  if (slot.kind === "workspace-number" && workspaces.some((w) => w.number !== undefined)) {
    return (
      <Form.Dropdown id={id} title="Workspace" info={slot.summary} autoFocus={props.autoFocus}>
        {workspaces
          .filter((w) => w.number !== undefined)
          .map((w) => (
            <Form.Dropdown.Item
              key={w.id}
              value={String(w.number)}
              title={`${w.number} — ${w.displayName || w.rawName}`}
            />
          ))}
      </Form.Dropdown>
    );
  }
  if (slot.kind === "scratchpad-index") {
    return (
      <Form.Dropdown id={id} title="Scratchpad" info={slot.summary} autoFocus={props.autoFocus}>
        {Array.from({ length: 10 }, (_, i) => (
          <Form.Dropdown.Item key={i} value={String(i + 1)} title={`Scratchpad ${i + 1}`} />
        ))}
      </Form.Dropdown>
    );
  }
  return (
    <Form.TextField
      id={id}
      title={title}
      placeholder={slot.placeholder}
      info={slot.summary}
      autoFocus={props.autoFocus}
    />
  );
}
