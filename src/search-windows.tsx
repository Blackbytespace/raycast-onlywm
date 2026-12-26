import { List } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { listWindows, listWorkspaces } from "./lib/cli";
import { appPaths } from "./lib/apps";
import WindowItem from "./components/WindowItem";

export default function Command() {
  const { data, isLoading, revalidate } = useCachedPromise(
    async () => {
      const [windows, workspaces, paths] = await Promise.all([listWindows(), listWorkspaces(), appPaths()]);
      return { windows, workspaces, paths };
    },
    [],
    { failureToastOptions: { title: "Could not load windows" } },
  );

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Search windows by title, app or workspace…">
      {data?.windows.map((w) => (
        <WindowItem key={w.id} w={w} data={data} revalidate={revalidate} />
      ))}
    </List>
  );
}
