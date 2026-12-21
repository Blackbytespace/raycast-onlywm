import { runNoView } from "./lib/no-view";

export default async function Command() {
  await runNoView(["switch-workspace", "back-and-forth"]);
}
