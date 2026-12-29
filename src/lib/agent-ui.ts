import { Color, Icon, Image } from "@raycast/api";
import { execFile } from "node:child_process";
import { Agent, AgentState, ContextLevel, contextLevel } from "./agents";
import { NOTIFICATION_ICONS } from "./agent-hooks";

export const STATE_ICONS: Record<AgentState, Image.ImageLike> = {
  "needs-input": { source: Icon.ExclamationMark, tintColor: Color.Orange },
  done: { source: Icon.CheckCircle, tintColor: Color.Green },
  working: { source: Icon.CircleProgress50, tintColor: Color.Blue },
  running: { source: Icon.Play, tintColor: Color.Blue },
  idle: { source: Icon.Circle, tintColor: Color.SecondaryText },
  stale: { source: Icon.Moon, tintColor: Color.SecondaryText },
};

export const STATE_COLORS: Record<AgentState, Color> = {
  "needs-input": Color.Orange,
  done: Color.Green,
  working: Color.Blue,
  running: Color.Blue,
  idle: Color.SecondaryText,
  stale: Color.SecondaryText,
};

/** Show a macOS notification with its status icon (used when the Claude Code hooks are not installed). */
export function notify(state: keyof typeof NOTIFICATION_ICONS, title: string, text: string, subtitle = ""): void {
  const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  execFile("/usr/bin/osascript", [
    "-e",
    `display notification ${q(text)} with title ${q(`${NOTIFICATION_ICONS[state]} ${title}`)} subtitle ${q(subtitle)} sound name "Tink"`,
  ]);
}

export function agentLabel(a: Agent): string {
  return a.kind === "claude" ? a.name : `${a.kindLabel} · ${a.name}`;
}

export const CONTEXT_COLORS: Record<ContextLevel, Color> = {
  small: Color.Green,
  medium: Color.Orange,
  big: Color.Red,
};

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

/** Context size, colour and explanation of an agent, if known. */
export function contextInfo(
  a: Agent,
): { text: string; color: Color; level: ContextLevel; tooltip: string } | undefined {
  if (a.contextTokens === undefined) return undefined;
  const level = contextLevel(a.contextTokens);
  const advice =
    level === "big" ? " Big: consider resetting this session." : level === "medium" ? " Medium." : " Small.";
  return {
    text: formatTokens(a.contextTokens),
    color: CONTEXT_COLORS[level],
    level,
    tooltip: `Context: ${a.contextTokens.toLocaleString("en-US")} tokens.${advice}`,
  };
}

/** "45s", "12m", "1h 05m". */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** An agent's estimated time left, for display: "~12m left", with how it was estimated. */
export function estimateInfo(a: Agent): { tag: string; tooltip: string } | undefined {
  const e = a.estimate;
  if (!e || a.state !== "working") return undefined;
  const lines = [`Task running for ${formatDuration(e.elapsedMs)}`];
  if (e.milestone) lines.push(`Last step: ${e.milestone.name}, ${formatDuration(Date.now() - e.milestone.at)} ago`);
  lines.push(
    e.basis
      ? `Estimated from ${e.basis} similar past tasks in this project and the time already spent`
      : "No similar past task: estimated from the time already spent",
  );
  return { tag: `~${formatDuration(e.remainingMs)} left`, tooltip: lines.join("\n") };
}
