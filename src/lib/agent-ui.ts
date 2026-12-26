import { Color, Icon, Image } from "@raycast/api";
import { execFile } from "node:child_process";
import { Agent, AgentState } from "./agents";

export const STATE_ICONS: Record<AgentState, Image.ImageLike> = {
  "needs-input": { source: Icon.ExclamationMark, tintColor: Color.Orange },
  done: { source: Icon.CheckCircle, tintColor: Color.Green },
  working: { source: Icon.CircleProgress50, tintColor: Color.Blue },
  running: { source: Icon.Play, tintColor: Color.Blue },
  idle: { source: Icon.Circle, tintColor: Color.SecondaryText },
};

export const STATE_COLORS: Record<AgentState, Color> = {
  "needs-input": Color.Orange,
  done: Color.Green,
  working: Color.Blue,
  running: Color.Blue,
  idle: Color.SecondaryText,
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
