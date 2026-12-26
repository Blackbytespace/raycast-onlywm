import { List } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { workspaceWindowsForSwitching } from "./lib/workspace-windows";
import { appPaths } from "./lib/apps";
import WindowItem from "./components/WindowItem";

export default function Command() {
  const { data, isLoading, revalidate } = usePromise(
    async () => {
      const [{ windows, workspaces, current }, paths] = await Promise.all([workspaceWindowsForSwitching(), appPaths()]);
      return { windows, workspaces, paths, current };
    },
    [],
    { failureToastOptions: { title: "Could not load windows" } },
  );

  const label = data?.current ? data.current.displayName || data.current.rawName : "";
  return (
    <List
      isLoading={isLoading}
      selectedItemId={data?.windows[0]?.id}
      navigationTitle={label ? `Windows in ${label}` : "Windows in Current Workspace"}
      searchBarPlaceholder={label ? `Search windows in “${label}”…` : "Search windows…"}
    >
      <List.EmptyView title="No windows in this workspace" />
      {data?.windows.map((w) => (
        <WindowItem key={w.id} w={w} data={data} revalidate={revalidate} showWorkspace={false} />
      ))}
    </List>
  );
}
