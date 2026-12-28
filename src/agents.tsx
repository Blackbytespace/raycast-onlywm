import {
  Action,
  ActionPanel,
  Alert,
  Icon,
  Keyboard,
  List,
  Toast,
  closeMainWindow,
  confirmAlert,
  open,
  popToRoot,
  showToast,
} from "@raycast/api";
import { useCachedPromise, usePromise } from "@raycast/utils";
import { useEffect, useRef, useState } from "react";
import { errorMessage, focusWorkspace, windowAction } from "./lib/cli";
import { appIcon, appPaths } from "./lib/apps";
import {
  Agent,
  STATE_ORDER,
  STATE_TITLES,
  canClose,
  claudeTranscript,
  closeAgent,
  focusAgent,
  isListed,
  lastExchange,
  listAgents,
  markSeen,
  since,
  workspaceText,
} from "./lib/agents";
import { CLAUDE_SETTINGS, hooksInstalled, installHooks, uninstallHooks } from "./lib/agent-hooks";
import { STATE_COLORS, STATE_ICONS, agentLabel, contextInfo } from "./lib/agent-ui";

const REFRESH_MS = 5000;

function clip(text: string | undefined, max: number): string {
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

function quote(text: string): string {
  return text
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");
}

function AgentDetail({ a }: { a: Agent }) {
  const { data, isLoading } = usePromise(lastExchange, [a], { failureToastOptions: undefined });
  const ctx = contextInfo(a);
  const parts: string[] = [];
  if (a.message) parts.push(`**Waiting for you:** ${a.message}`);
  if (data?.prompt) parts.push(`### Last prompt\n\n${quote(clip(data.prompt, 1200))}`);
  if (data?.reply) parts.push(`### Last answer\n\n${clip(data.reply, 4000)}`);
  if (!parts.length && !isLoading)
    parts.push(a.kind === "claude" ? "_No messages yet._" : "_No transcript for this agent._");
  return (
    <List.Item.Detail
      isLoading={isLoading}
      markdown={parts.join("\n\n")}
      metadata={
        <List.Item.Detail.Metadata>
          <List.Item.Detail.Metadata.TagList title="State">
            <List.Item.Detail.Metadata.TagList.Item text={STATE_TITLES[a.state]} color={STATE_COLORS[a.state]} />
          </List.Item.Detail.Metadata.TagList>
          {a.stateSince ? <List.Item.Detail.Metadata.Label title="Since" text={`${since(a.stateSince)} ago`} /> : null}
          {ctx && (
            <List.Item.Detail.Metadata.TagList title="Context">
              <List.Item.Detail.Metadata.TagList.Item
                text={`${a.contextTokens!.toLocaleString("en-US")} tokens`}
                color={ctx.color}
              />
            </List.Item.Detail.Metadata.TagList>
          )}
          <List.Item.Detail.Metadata.Label title="Agent" text={a.kindLabel} />
          <List.Item.Detail.Metadata.Label title="Folder" text={a.cwd || "—"} />
          <List.Item.Detail.Metadata.Label title="Workspace" text={workspaceText(a) || "—"} />
          <List.Item.Detail.Metadata.Label title="App" text={a.hostApp?.name ?? "—"} />
        </List.Item.Detail.Metadata>
      }
    />
  );
}

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(
    async () => {
      const [all, hooks, paths] = await Promise.all([listAgents(), hooksInstalled(), appPaths()]);
      // Claude sessions whose VS Code tab was closed are hidden (their process still runs).
      const tabClosed = all.filter((a) => !isListed(a) && canClose(a));
      return { agents: all.filter(isListed), tabClosed, hooks, paths };
    },
    [],
    { keepPreviousData: true, failureToastOptions: { title: "Could not list agents" } },
  );
  const [showDetail, setShowDetail] = useState(true);

  useEffect(() => {
    const t = setInterval(revalidate, REFRESH_MS);
    return () => clearInterval(t);
  }, [revalidate]);

  const agents = data?.agents ?? [];

  // The list first shows cached agents, then the fresh ones in a new order, and Raycast
  // would keep whichever row it picked first. Select the top agent once fresh data is in,
  // then leave the selection to the user across refreshes.
  const [selectedId, setSelectedId] = useState<string>();
  const selectedInitially = useRef(false);
  useEffect(() => {
    if (selectedInitially.current || isLoading || !data) return;
    selectedInitially.current = true;
    if (data.agents.length) setSelectedId(data.agents[0].id);
  }, [isLoading, data]);

  const stale = agents.filter((a) => a.state === "stale" && canClose(a));

  async function closeOne(a: Agent) {
    const ok = await confirmAlert({
      title: `Close "${agentLabel(a)}"?`,
      message:
        "Stops this Claude session. The conversation is saved and can be reopened from Claude's history. Close its tab in VS Code afterwards.",
      primaryAction: { title: "Close Session", style: Alert.ActionStyle.Destructive },
    });
    if (!ok) return;
    const toast = await showToast({ style: Toast.Style.Animated, title: "Closing session…" });
    try {
      const stopped = await closeAgent(a);
      toast.style = stopped ? Toast.Style.Success : Toast.Style.Failure;
      toast.title = stopped ? `Closed ${agentLabel(a)}` : "The session did not stop";
      if (stopped && a.window) {
        toast.message = "Close its tab in VS Code";
        toast.primaryAction = {
          title: "Show Window",
          onAction: async () => {
            if (a.workspace) await focusWorkspace(a.workspace.rawName);
            await windowAction("focus", a.window!.id);
          },
        };
      }
    } catch (e) {
      toast.style = Toast.Style.Failure;
      toast.title = "Could not close session";
      toast.message = errorMessage(e);
    }
    revalidate();
  }

  async function closeMany(list: Agent[], kind: string, afterwards: string) {
    if (!list.length) return;
    const names = list.map((a) => `• ${agentLabel(a)} (${a.project}, ${since(a.stateSince)})`);
    const ok = await confirmAlert({
      title: `Close ${list.length} ${kind} session${list.length > 1 ? "s" : ""}?`,
      message: `${names.slice(0, 15).join("\n")}${names.length > 15 ? `\n…and ${names.length - 15} more` : ""}\n\nConversations are saved and can be reopened from Claude's history.${afterwards ? ` ${afterwards}` : ""}`,
      primaryAction: { title: "Close All", style: Alert.ActionStyle.Destructive },
    });
    if (!ok) return;
    const toast = await showToast({ style: Toast.Style.Animated, title: `Closing ${list.length} sessions…` });
    let closed = 0;
    const failed: string[] = [];
    for (const a of list) {
      try {
        if (await closeAgent(a)) closed++;
        else failed.push(agentLabel(a));
      } catch {
        failed.push(agentLabel(a));
      }
    }
    toast.style = failed.length ? Toast.Style.Failure : Toast.Style.Success;
    toast.title = `Closed ${closed} session${closed === 1 ? "" : "s"}`;
    toast.message = failed.length ? `Could not close: ${failed.join(", ")}` : afterwards;
    revalidate();
  }

  const closeStale = () => closeMany(stale, "stale", "Close their tabs in VS Code afterwards.");
  const tabClosed = data?.tabClosed ?? [];
  const closeTabClosed = () => closeMany(tabClosed, "background", "");

  async function toggleHooks() {
    try {
      if (data?.hooks) {
        const ok = await confirmAlert({
          title: "Remove Claude Code hooks?",
          message: "Notifications will then only come from the menu bar, every 10 seconds, for finished agents.",
          primaryAction: { title: "Remove", style: Alert.ActionStyle.Destructive },
        });
        if (!ok) return;
        await uninstallHooks();
        await showToast({ style: Toast.Style.Success, title: "Claude Code hooks removed" });
      } else {
        await installHooks();
        await showToast({
          style: Toast.Style.Success,
          title: "Claude Code hooks installed",
          message: "New and restarted sessions notify instantly",
        });
      }
      revalidate();
    } catch (e) {
      await showToast({ style: Toast.Style.Failure, title: "Could not update hooks", message: errorMessage(e) });
    }
  }

  return (
    <List
      isLoading={isLoading}
      isShowingDetail={showDetail}
      selectedItemId={selectedId}
      onSelectionChange={(id) => {
        if (selectedInitially.current && id) setSelectedId(id);
      }}
      searchBarPlaceholder="Search agents, projects, workspaces…"
    >
      {data && !data.hooks && (
        <List.Section title="Setup">
          <List.Item
            title="Install Claude Code Hooks"
            subtitle="Get notified instantly when an agent needs you or finishes"
            icon={Icon.Bell}
            detail={
              <List.Item.Detail
                markdown={`Adds hooks to \`${CLAUDE_SETTINGS}\` (a backup is saved as \`settings.json.bak\`).\n\nThey record when a Claude Code session asks for permission, asks a question, or finishes, and show a macOS notification. Remove them at any time from this list.`}
              />
            }
            actions={
              <ActionPanel>
                <Action title="Install Hooks" icon={Icon.Bell} onAction={toggleHooks} />
              </ActionPanel>
            }
          />
        </List.Section>
      )}
      {STATE_ORDER.map((state) => {
        const list = agents.filter((a) => a.state === state);
        if (!list.length) return null;
        return (
          <List.Section key={state} title={STATE_TITLES[state]} subtitle={String(list.length)}>
            {list.map((a) => (
              <List.Item
                key={a.id}
                id={a.id}
                title={agentLabel(a)}
                subtitle={showDetail ? undefined : a.project !== a.name ? a.project : undefined}
                icon={STATE_ICONS[a.state]}
                keywords={[
                  a.project,
                  a.kindLabel,
                  a.workspace?.displayName ?? "",
                  a.workspace?.rawName ?? "",
                  contextInfo(a) ? `${contextInfo(a)!.level}-context` : "",
                ]}
                accessories={
                  showDetail
                    ? [...contextAccessory(a), { text: workspaceText(a) }]
                    : [
                        ...contextAccessory(a),
                        ...(a.message ? [{ icon: Icon.SpeechBubble, tooltip: a.message }] : []),
                        {
                          icon: appIcon(data?.paths, a.hostApp?.bundleId),
                          text: workspaceText(a),
                          tooltip: "Workspace",
                        },
                        { text: since(a.stateSince), tooltip: `${STATE_TITLES[a.state]} for ${since(a.stateSince)}` },
                      ]
                }
                detail={showDetail ? <AgentDetail a={a} /> : undefined}
                actions={
                  <ActionPanel>
                    <ActionPanel.Section>
                      <Action
                        title="Focus Agent"
                        icon={Icon.ArrowRight}
                        onAction={async () => {
                          try {
                            await closeMainWindow({ clearRootSearch: true });
                            await focusAgent(a);
                            await popToRoot();
                          } catch (e) {
                            await showToast({
                              style: Toast.Style.Failure,
                              title: "Could not focus agent",
                              message: errorMessage(e),
                            });
                          }
                        }}
                      />
                      <Action
                        title={showDetail ? "Hide Details" : "Show Details"}
                        icon={Icon.Sidebar}
                        shortcut={{ modifiers: ["cmd"], key: "d" }}
                        onAction={() => setShowDetail((v) => !v)}
                      />
                      {a.state === "done" && (
                        <Action
                          title="Mark as Seen"
                          icon={Icon.Checkmark}
                          shortcut={Keyboard.Shortcut.Common.Duplicate}
                          onAction={async () => {
                            await markSeen(a.id);
                            revalidate();
                          }}
                        />
                      )}
                    </ActionPanel.Section>
                    {(canClose(a) || stale.length > 0 || tabClosed.length > 0) && (
                      <ActionPanel.Section>
                        {canClose(a) && (
                          <Action
                            title="Close Session"
                            icon={Icon.XMarkCircle}
                            style={Action.Style.Destructive}
                            shortcut={{ modifiers: ["ctrl"], key: "x" }}
                            onAction={() => closeOne(a)}
                          />
                        )}
                        {stale.length > 0 && (
                          <Action
                            title={`Close ${stale.length} Stale Session${stale.length > 1 ? "s" : ""}`}
                            icon={Icon.Trash}
                            style={Action.Style.Destructive}
                            shortcut={{ modifiers: ["ctrl", "shift"], key: "x" }}
                            onAction={closeStale}
                          />
                        )}
                        {tabClosed.length > 0 && (
                          <Action
                            title={`Close ${tabClosed.length} Session${tabClosed.length > 1 ? "s" : ""} Without a Tab`}
                            icon={Icon.Trash}
                            style={Action.Style.Destructive}
                            onAction={closeTabClosed}
                          />
                        )}
                      </ActionPanel.Section>
                    )}
                    <ActionPanel.Section>
                      {a.cwd && <Action.ShowInFinder title="Open Folder" path={a.cwd} />}
                      {a.cwd && (
                        <Action.CopyToClipboard
                          title="Copy Folder Path"
                          content={a.cwd}
                          shortcut={Keyboard.Shortcut.Common.CopyPath}
                        />
                      )}
                      {a.kind === "claude" && <OpenTranscript a={a} />}
                    </ActionPanel.Section>
                    <ActionPanel.Section>
                      <Action
                        title={data?.hooks ? "Remove Claude Code Hooks" : "Install Claude Code Hooks"}
                        icon={Icon.Bell}
                        onAction={toggleHooks}
                      />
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
            ))}
          </List.Section>
        );
      })}
      {!isLoading && agents.length === 0 && <List.EmptyView icon={Icon.Terminal} title="No agents running" />}
    </List>
  );
}

function contextAccessory(a: Agent): List.Item.Accessory[] {
  const ctx = contextInfo(a);
  return ctx ? [{ tag: { value: ctx.text, color: ctx.color }, tooltip: ctx.tooltip }] : [];
}

function OpenTranscript({ a }: { a: Agent }) {
  return (
    <Action
      title="Open Transcript"
      icon={Icon.Document}
      shortcut={{ modifiers: ["cmd", "shift"], key: "t" }}
      onAction={async () => {
        const path = await claudeTranscript(a);
        if (!path) {
          await showToast({ style: Toast.Style.Failure, title: "Transcript not found" });
          return;
        }
        await open(path);
      }}
    />
  );
}
