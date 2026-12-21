import { Action, ActionPanel, Color, Form, Icon, List, useNavigation } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { command, getDimming } from "./lib/cli";
import { perform } from "./lib/actions";

const STRENGTHS = [0.02, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.75, 1];

export default function Command() {
  const { data, isLoading, revalidate, mutate } = useCachedPromise(getDimming, [], {
    failureToastOptions: { title: "Could not read inactive dimming" },
  });

  const set = (words: string[], optimistic: Partial<NonNullable<typeof data>>) =>
    perform(() =>
      mutate(command("set-inactive-dimming", ...words), {
        optimisticUpdate: (d) => (d ? { ...d, ...optimistic } : d),
      }),
    ).then(revalidate);

  const check = (on: boolean) => (on ? { source: Icon.CheckCircle, tintColor: Color.Green } : Icon.Circle);
  const pct = (n: number) => `${Math.round(n * 100)}%`;

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Inactive window dimming…">
      <List.Section title="State">
        <List.Item
          title={data?.enabled ? "Dimming On" : "Dimming Off"}
          subtitle="Press Enter to toggle"
          icon={data?.enabled ? { source: Icon.LightBulbOff, tintColor: Color.Yellow } : Icon.LightBulb}
          accessories={data ? [{ text: `${data.direction}, ${pct(data.strength)}` }] : []}
          actions={
            <ActionPanel>
              <Action
                title={data?.enabled ? "Turn off" : "Turn on"}
                icon={Icon.Power}
                onAction={() => set([data?.enabled ? "off" : "on"], { enabled: !data?.enabled })}
              />
            </ActionPanel>
          }
        />
      </List.Section>
      <List.Section title="Direction">
        {(["dark", "light"] as const).map((dir) => (
          <List.Item
            key={dir}
            title={dir === "dark" ? "Darken Inactive Windows" : "Lighten Inactive Windows"}
            icon={check(data?.direction === dir)}
            actions={
              <ActionPanel>
                <Action
                  title={`Use ${dir}`}
                  icon={dir === "dark" ? Icon.Moon : Icon.Sun}
                  onAction={() => set(["direction", dir], { direction: dir })}
                />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
      <List.Section title="Strength">
        {STRENGTHS.map((s) => (
          <List.Item
            key={s}
            title={pct(s)}
            icon={check(data !== undefined && Math.abs(data.strength - s) < 0.001)}
            actions={
              <ActionPanel>
                <Action
                  title={`Set Strength to ${pct(s)}`}
                  icon={Icon.Gauge}
                  onAction={() => set(["strength", String(s)], { strength: s })}
                />
                <Action.Push
                  title="Custom Strength…"
                  icon={Icon.Pencil}
                  target={<CustomStrength current={data?.strength} onDone={revalidate} />}
                />
              </ActionPanel>
            }
          />
        ))}
        <List.Item
          title="Custom…"
          icon={Icon.Pencil}
          actions={
            <ActionPanel>
              <Action.Push
                title="Custom Strength…"
                icon={Icon.Pencil}
                target={<CustomStrength current={data?.strength} onDone={revalidate} />}
              />
            </ActionPanel>
          }
        />
      </List.Section>
    </List>
  );
}

function CustomStrength(props: { current?: number; onDone: () => void }) {
  const { pop } = useNavigation();
  return (
    <Form
      navigationTitle="Custom Dimming Strength"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Set Strength"
            onSubmit={async (v: { percent: string }) => {
              const n = Number(v.percent.replace("%", "").trim()) / 100;
              if (!Number.isFinite(n) || n < 0 || n > 1) return;
              if (
                await perform(() => command("set-inactive-dimming", "strength", String(n)), {
                  success: `Strength ${Math.round(n * 100)}%`,
                })
              ) {
                pop();
                props.onDone();
              }
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="percent"
        title="Strength (%)"
        placeholder="0 – 100"
        defaultValue={props.current !== undefined ? String(Math.round(props.current * 100)) : ""}
        autoFocus
      />
    </Form>
  );
}
