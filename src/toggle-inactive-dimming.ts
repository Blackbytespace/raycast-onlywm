import { runNoView } from "./lib/no-view";

export default async function Command() {
  await runNoView(["toggle-inactive-dimming"], "Toggled inactive dimming");
}
