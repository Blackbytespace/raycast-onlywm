import { LaunchProps, Toast, showHUD, showToast } from "@raycast/api";
import { errorMessage, markAction } from "./lib/cli";

export default async function Command(props: LaunchProps<{ arguments: Arguments.FocusMark }>) {
  const name = props.arguments.mark.trim();
  try {
    await markAction("focus", name);
  } catch (e) {
    await showToast({ style: Toast.Style.Failure, title: `Could not focus mark "${name}"`, message: errorMessage(e) });
    return;
  }
  await showHUD(`Focused ${name}`);
}
