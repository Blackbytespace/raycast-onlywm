import { LaunchProps } from "@raycast/api";
import { runNoView } from "./lib/no-view";

/** Run `omniwmctl command <words>`; used by quicklinks created from the Run Command list. */
export default async function Command(props: LaunchProps<{ arguments: Arguments.RunOmniwmCommand }>) {
  const words = props.arguments.command
    .trim()
    .replace(/^command\s+/, "")
    .split(/\s+/)
    .filter(Boolean);
  await runNoView(words);
}
