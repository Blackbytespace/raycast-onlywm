import {
  Icon,
  LaunchType,
  LocalStorage,
  MenuBarExtra,
  Toast,
  launchCommand,
  showHUD,
  showToast,
  Keyboard,
} from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { errorMessage } from "./lib/cli";
import {
  Agent,
  AgentState,
  STATE_ORDER,
  STATE_TITLES,
  autoCloseIdle,
  listClosed,
  resumeClosed,
  focusAgent,
  isListed,
  isWatching,
  listAgents,
  markSeen,
  needsYou,
  since,
  workspaceText,
} from "./lib/agents";
import { hooksInstalled, installHooks } from "./lib/agent-hooks";
import { STATE_ICONS, agentLabel, contextInfo, estimateInfo, notify } from "./lib/agent-ui";

const PREV_KEY = "agent-previous-states";

/** Without hooks, notify when an agent went from working to finished since the last refresh. */
async function pollNotify(agents: Agent[]) {
  const raw = await LocalStorage.getItem<string>(PREV_KEY);
  let prev: Record<string, AgentState> = {};
  try {
    prev = raw ? JSON.parse(raw) : {};
  } catch {
    prev = {};
  }
  for (const a of agents) {
    if (prev[a.id] === "working" && (a.state === "done" || a.state === "idle")) {
      if (await isWatching(a)) await markSeen(a.id);
      else notify("done", agentLabel(a), "Finished", a.project);
    }
  }
  await LocalStorage.setItem(PREV_KEY, JSON.stringify(Object.fromEntries(agents.map((a) => [a.id, a.state]))));
}

async function load() {
  const [all, hooks] = await Promise.all([listAgents(), hooksInstalled()]);
  if (!hooks) await pollNotify(all);
  const closedNow = await autoCloseIdle(all);
  const running = all.filter((a) => !closedNow.has(a.id));
  const closed = await listClosed(running);
  // Claude sessions whose VS Code tab was closed are hidden, as in the Agents list.
  return { agents: running.filter(isListed), closed, hooks };
}

function menuIcon(agents: Agent[]) {
  if (agents.some((a) => a.state === "needs-input")) return STATE_ICONS["needs-input"];
  if (agents.some((a) => a.state === "done")) return STATE_ICONS.done;
  if (agents.some((a) => a.state === "working" || a.state === "running")) return Icon.CircleProgress50;
  return Icon.Terminal;
}

function bigCount(list: Agent[]): number {
  return list.filter((a) => contextInfo(a)?.level === "big").length;
}

function AgentItem({ a, onDone }: { a: Agent; onDone: () => void }) {
  const ws = workspaceText(a);
  const ctx = contextInfo(a);
  const subtitle = [
    a.project !== a.name ? a.project : "",
    ws,
    since(a.stateSince),
    estimateInfo(a)?.tag ?? "",
    ctx ? `${ctx.text}${ctx.level === "big" ? " ⚠︎" : ""}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <MenuBarExtra.Item
      title={agentLabel(a)}
      subtitle={subtitle}
      icon={STATE_ICONS[a.state]}
      tooltip={[a.message ?? a.cwd, ctx?.tooltip].filter(Boolean).join("\n")}
      onAction={async () => {
        try {
          await focusAgent(a);
          onDone();
        } catch (e) {
          await showToast({ style: Toast.Style.Failure, title: "Could not focus agent", message: errorMessage(e) });
        }
      }}
    />
  );
}

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(load, []);
  const agents = data?.agents ?? [];
  const waiting = agents.filter(needsYou).length;

  return (
    <MenuBarExtra
      icon={menuIcon(agents)}
      title={waiting ? String(waiting) : undefined}
      tooltip={`${agents.length} agents · ${waiting} need you`}
      isLoading={isLoading}
    >
      {agents.length === 0 && !isLoading && <MenuBarExtra.Item title="No agents running" />}
      {STATE_ORDER.filter((s) => s !== "idle" && s !== "stale").map((state) => {
        const list = agents.filter((a) => a.state === state);
        if (!list.length) return null;
        return (
          <MenuBarExtra.Section key={state} title={`${STATE_TITLES[state]} (${list.length})`}>
            {list.map((a) => (
              <AgentItem key={a.id} a={a} onDone={revalidate} />
            ))}
          </MenuBarExtra.Section>
        );
      })}
      {(["idle", "stale"] as const).some((st) => agents.some((a) => a.state === st)) && (
        <MenuBarExtra.Section>
          {(["idle", "stale"] as const).map((st) => {
            const list = agents.filter((a) => a.state === st);
            if (!list.length) return null;
            return (
              <MenuBarExtra.Submenu
                key={st}
                title={`${STATE_TITLES[st]} (${list.length}${bigCount(list) ? ` · ${bigCount(list)} big` : ""})`}
                icon={STATE_ICONS[st]}
              >
                {list.map((a) => (
                  <AgentItem key={a.id} a={a} onDone={revalidate} />
                ))}
                {st === "stale" && (
                  <MenuBarExtra.Section>
                    <MenuBarExtra.Item
                      title="Review and Close Stale Sessions…"
                      icon={Icon.Trash}
                      onAction={() => launchCommand({ name: "agents", type: LaunchType.UserInitiated })}
                    />
                  </MenuBarExtra.Section>
                )}
              </MenuBarExtra.Submenu>
            );
          })}
        </MenuBarExtra.Section>
      )}
      {(data?.closed ?? []).length > 0 && (
        <MenuBarExtra.Section>
          <MenuBarExtra.Submenu title={`Recently Closed (${data!.closed.length})`} icon={Icon.XMarkCircle}>
            {data!.closed.map((c) => (
              <MenuBarExtra.Item
                key={c.id}
                title={c.name}
                subtitle={`${c.project !== c.name ? `${c.project} · ` : ""}${c.by === "auto" ? "auto-closed" : "closed"} ${since(c.closedAt)} ago`}
                tooltip="Resume this session"
                onAction={() => resumeClosed(c).catch(() => undefined)}
              />
            ))}
          </MenuBarExtra.Submenu>
        </MenuBarExtra.Section>
      )}
      <MenuBarExtra.Section>
        <MenuBarExtra.Item
          title="Open Agents List"
          icon={Icon.List}
          shortcut={{ modifiers: ["cmd"], key: "l" }}
          onAction={() => launchCommand({ name: "agents", type: LaunchType.UserInitiated })}
        />
        {data && !data.hooks && (
          <MenuBarExtra.Item
            title="Install Claude Code Hooks…"
            subtitle="instant notifications"
            icon={Icon.Bell}
            onAction={async () => {
              try {
                await installHooks();
                await showHUD("Claude Code hooks installed");
                revalidate();
              } catch (e) {
                await showToast({
                  style: Toast.Style.Failure,
                  title: "Could not install hooks",
                  message: errorMessage(e),
                });
              }
            }}
          />
        )}
        <MenuBarExtra.Item
          title="Refresh"
          icon={Icon.ArrowClockwise}
          shortcut={Keyboard.Shortcut.Common.Refresh}
          onAction={revalidate}
        />
      </MenuBarExtra.Section>
    </MenuBarExtra>
  );
}
