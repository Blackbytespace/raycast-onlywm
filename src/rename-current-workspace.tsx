import { Detail, LaunchProps, Toast, closeMainWindow, popToRoot, showHUD, showToast } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { useEffect, useRef } from "react";
import RenameForm from "./components/RenameForm";
import { errorMessage, listWorkspaces } from "./lib/cli";
import { readConfig } from "./lib/config";
import { RenameTarget, renameDisplayName } from "./lib/rename";

async function loadCurrent() {
  const [workspaces, config] = await Promise.all([listWorkspaces(), readConfig().catch(() => undefined)]);
  const current = workspaces.find((w) => w.isCurrent) ?? workspaces.find((w) => w.isFocused);
  if (!current) throw new Error("OmniWM reports no current workspace");
  const entry = config?.workspaces.find((c) => c.name === current.rawName);
  const target: RenameTarget = { name: current.rawName, live: true, configId: entry?.id };
  return { target, label: current.displayName || current.rawName, configDisplayName: entry?.displayName };
}

export default function Command(props: LaunchProps<{ arguments: Arguments.RenameCurrentWorkspace }>) {
  const quickName = props.arguments.name?.trim();
  const { data, isLoading, error } = useCachedPromise(loadCurrent, [], { keepPreviousData: false });
  const done = useRef(false);

  // With a name argument, rename right away and close.
  useEffect(() => {
    if (!quickName || !data || done.current) return;
    done.current = true;
    (async () => {
      try {
        const { shown } = await renameDisplayName(data.target, quickName);
        await showHUD(`Renamed to ${shown}`);
        await closeMainWindow({ clearRootSearch: true });
        await popToRoot();
      } catch (e) {
        await showToast({ style: Toast.Style.Failure, title: "Could not rename workspace", message: errorMessage(e) });
      }
    })();
  }, [quickName, data]);

  if (error) return <Detail markdown={`# Could not read the current workspace\n\n${error.message}`} />;
  if (quickName || isLoading || !data) return <Detail isLoading markdown="" />;

  return <RenameForm target={data.target} label={data.label} configDisplayName={data.configDisplayName} standalone />;
}
