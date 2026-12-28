import { Color, Icon, Image } from "@raycast/api";
import { execFile } from "node:child_process";
import { Agent, AgentState, ContextLevel, contextLevel, measuredRemainingMs } from "./agents";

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

/** Show a macOS notification (used when the Claude Code hooks are not installed). */
export function notify(title: string, text: string, subtitle = ""): void {
  const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  execFile("/usr/bin/osascript", [
    "-e",
    `display notification ${q(text)} with title ${q(title)} subtitle ${q(subtitle)} sound name "Tink"`,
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

/**
 * An agent's last progress report, for display: "45% · ~3m left". `step` is the PROGRESS report
 * (the step under way), `overall` the OVERALL one (the session's whole task). The time left is
 * measured from the agent's pace; its own estimate is the fallback until there is a pace to measure.
 */
export function progressInfo(
  a: Agent,
  kind: "step" | "overall" = "step",
): { tag: string; text: string; tooltip: string } | undefined {
  const p = kind === "step" ? a.progress : a.overall;
  if (!p || (a.state !== "working" && a.state !== "needs-input")) return undefined;
  const now = Date.now();
  const pct = `${Math.round(p.percent)}%`;
  const measured = measuredRemainingMs(p, a.turnStart, now);
  const guessed = p.estimateMs !== undefined ? p.estimateMs - (now - p.at) : undefined;
  const remaining = p.percent >= 100 ? 0 : (measured ?? guessed);
  let left = "";
  if (p.percent >= 100) left = "finishing";
  else if (remaining !== undefined) left = remaining > 0 ? `~${formatDuration(remaining)} left` : "overdue";
  const notes = [`Reported ${formatDuration(Math.max(0, now - p.at))} ago`];
  if (measured !== undefined) notes.push("time left measured from its pace");
  if (p.estimateMs !== undefined) notes.push(`the agent estimated ${formatDuration(p.estimateMs)} left`);
  const label = kind === "step" ? "PROGRESS" : "OVERALL";
  const prefix = kind === "overall" ? "Task " : "";
  return {
    tag: `${prefix}${left ? `${pct} · ${left}` : pct}`,
    text: p.text,
    tooltip: `${label} ${pct}${p.text ? ` - ${p.text}` : ""}\n${notes.join("; ")}`,
  };
}
