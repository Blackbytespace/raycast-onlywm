<p align="center">
  <img src="assets/onlywm.png" width="128" height="128" alt="OnlyWM icon">
</p>

<h1 align="center">OnlyWM</h1>

<p align="center">Raycast extension for <a href="https://github.com/OmniNull/OmniWM">OmniWM</a></p>

Control [OmniWM](https://github.com/OmniNull/OmniWM) from Raycast through its `omniwmctl` CLI.

## Commands

- **Workspaces**: list and switch, create, rename, edit (display name, internal name, layout, monitor), move to monitor, delete; next / previous / back-and-forth; toggle layout; menu bar item with the current workspace.
- **Windows**: search and focus every managed window or only those of the current workspace, toggle between the last two windows or cycle through them all, move to a workspace, float/tile, close, summon; create a new window of any app in the current workspace; window marks; scratchpads 1–10, and moving the current window to one.
- **Displays**: overview with workspaces, geometry and gaps; swap workspace with monitor.
- **Commands**: run any OmniWM command (with argument forms), favorites, quicklinks.
- **App rules**: list, create, edit, reorder, delete, apply.
- **Appearance**: inactive dimming, shell themes, profiles, widget popouts, workspace bar.
- **Status**: connection, version, restart, diagnostics captures.
- **Agents**: menu bar icon and list of running coding agents (Claude Code, Codex, pi, OpenCode, Gemini CLI…) with their state (needs you, finished, working, idle), project and workspace; one click switches to the agent's workspace, window and Claude tab; "Focus Agent Needing You" for a hotkey.

## Requirements

- OmniWM running, with `omniwmctl` installed (default path `/opt/homebrew/bin/omniwmctl`, configurable in preferences).

## How workspace config is changed

`omniwmctl` cannot create, delete or re-assign workspaces, so those edits rewrite only the
`workspaces = { … }` block of `~/.config/omniwm/settings.luau` (path configurable). A backup is
written to `settings.luau.bak` first, and OmniWM reloads the file automatically.

## Agents and notifications

Claude Code sessions are read from `~/.claude/sessions`. Other agents are detected by process name
and shown as "running". Each agent is matched to its app window (VS Code, Ghostty, iTerm…) by
project folder, which gives its OmniWM workspace.

For instant notifications when a Claude Code session asks for permission, asks a question or
finishes, run **Install Claude Code Hooks** from the Agents list or menu bar. It adds hooks to
`~/.claude/settings.json` (backup in `settings.json.bak`) that run `~/.config/onlywm/agent-hook.py`.
Without the hooks, the menu bar notifies finished agents when it refreshes, every 10 seconds.

## Development

```sh
npm install
npm run dev
```
