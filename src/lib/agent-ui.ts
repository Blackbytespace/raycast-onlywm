import { Color, Icon, Image } from "@raycast/api";
import { execFile } from "node:child_process";
import { Agent, AgentState, ContextLevel, contextLevel } from "./agents";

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
