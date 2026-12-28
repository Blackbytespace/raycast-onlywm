import { Toast, closeMainWindow, showHUD, showToast } from "@raycast/api";
import { errorMessage } from "./lib/cli";
import { focusAgent, isListed, listAgents } from "./lib/agents";
import { agentLabel } from "./lib/agent-ui";

/** Focus the agent that has waited longest for you: needs input first, then finished. */
export default async function Command() {
  try {
    const agents = (await listAgents()).filter(isListed); // sorted: needs-input, done (oldest first), …
    const target = agents.find((a) => a.state === "needs-input") ?? agents.find((a) => a.state === "done");
    if (!target) {
      await showHUD("No agent needs you");
      return;
    }
    await closeMainWindow();
    await focusAgent(target);
    await showHUD(`${agentLabel(target)}${target.message ? `: ${target.message}` : ""}`);
  } catch (e) {
    await showToast({ style: Toast.Style.Failure, title: "Could not focus agent", message: errorMessage(e) });
  }
}
