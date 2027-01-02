import { useEnvironmentProviders, useMachines, useTemplates } from "@loft/client/queries/lists";
import { pluginOf } from "@loft/domain/Template";
import { ProviderRow } from "@loft/plugin/kit/EnvironmentProviders";
import { VitalsContext } from "@loft/plugin/kit/Vitals";
import { EnvironmentServers as Kinds } from "@loft/plugin/web/EnvironmentServers";
import type { SettingsThingsProps } from "@loft/plugin/web/SettingsPage";
import * as Plural from "@loft/utils/Plural";
import { AddButton } from "@loft/ui/AddButton";
import { DialogPresence } from "@loft/ui/dialogs";
import { Empty, State } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { BoxesIcon } from "lucide-react";
import { useState } from "react";

import type { OwnPage } from "#/components/frame/page.ts";
import { SettingsLink } from "#/components/frame/SettingsLink.tsx";
import { useVitals } from "#/components/environments/useVitals.ts";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { PluginDialog } from "#/components/plugins/PluginDialog.tsx";
import { addedTo } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

const TITLE = "Sandbox providers";

/** Its row here: the plugin has one of its own among the plugins. */
const awayKey = (plugin: string) => `away:${plugin}`;

/** The kinds that somebody could add one of now. */
export const useServerKinds = () => addedTo(usePlugins().contributed, Kinds);

/** All that makes environments, and plugins of such that are away. */
function useServers() {
  const { infos = [] } = usePlugins();
  const kinds = useServerKinds();
  const providers = useEnvironmentProviders();
  const machines = useMachines();
  const templates = useTemplates();
  const used = [...machines.map(({ spec }) => spec.provider), ...templates.map(({ provider }) => provider)];
  const missing = new Set(used.filter((id) => !providers.some((one) => one.id === id)).map(pluginOf));
  // Of a plugin that runs, only a server was removed that a template still names. The template says so.
  const away = [...missing].filter((id) => !kinds.some(({ plugin }) => plugin === id));
  return {
    kinds,
    servers: providers.flatMap((provider) => {
      const { id, made } = provider;
      const kind = kinds.find(({ plugin }) => plugin === pluginOf(id));
      // One that came with its plugin was added by nobody, and is nothing to a person before something is made with it.
      return kind !== undefined || made > 0 || used.includes(id) ? [{ provider, kind }] : [];
    }),
    away: away.map((plugin) => ({
      plugin,
      name: infos.find(({ id }) => id === plugin)?.name ?? plugin,
      count: machines.filter(({ spec, isAway }) => isAway && pluginOf(spec.provider) === plugin).length,
    })),
  };
}

interface AwayRowProps {
  readonly plugin: string;
  readonly name: string;
  /** How many environments are away with it. */
  readonly count: number;
}

const AwayRow = ({ plugin, name, count }: AwayRowProps) => (
  <SettingsRow
    id={awayKey(plugin)}
    title={name}
    icon={BoxesIcon}
    description={
      <>
        This plugin is off or not running.{" "}
        {count === 0
          ? "Templates that need it can't be used until it's back."
          : `Its ${count === 1 ? "1 sandbox is" : `${count} sandboxes are`} unavailable until it's back.`}
      </>
    }
    state={<State tone="warning">Unavailable</State>}
    control={
      <SettingsLink section="plugins" row={plugin} className="text-xs text-foreground underline underline-offset-4">
        Plugins
      </SettingsLink>
    }
  />
);

/** What Loft makes environments on. Nothing where that is nothing to the person. */
function EnvironmentServers() {
  const { kinds, servers, away } = useServers();
  const vitals = useVitals();
  const [adding, setAdding] = useState<(typeof kinds)[number]>();
  const [only, ...others] = kinds;
  if (only === undefined && servers.length === 0 && away.length === 0) {
    return null;
  }
  const close = () => {
    setAdding(undefined);
  };
  return (
    <VitalsContext value={vitals}>
      <SettingsSection
        compact
        id={null}
        title={TITLE}
        count={servers.length + away.length}
        action={
          only !== undefined && (
            <AddButton
              to={TITLE}
              adds={
                others.length === 0
                  ? () => {
                      setAdding(only);
                    }
                  : kinds.map((kind) => ({
                      label: `${kind.thing.title}…`,
                      icon: kind.thing.icon,
                      onSelect: () => {
                        setAdding(kind);
                      },
                    }))
              }
            />
          )
        }
      >
        {servers.length === 0 && away.length === 0 && <Empty>No providers yet.</Empty>}
        {servers.map(({ provider, kind }) => {
          const plain = <ProviderRow key={provider.id} provider={provider} icon={BoxesIcon} />;
          return kind === undefined ? (
            plain
          ) : (
            <PluginBoundary key={provider.id} plugin={kind.plugin} instead={plain}>
              <kind.thing.Row provider={provider} />
            </PluginBoundary>
          );
        })}
        {away.map((one) => (
          <AwayRow key={one.plugin} {...one} />
        ))}
      </SettingsSection>
      <DialogPresence>
        {adding === undefined ? undefined : (
          <PluginDialog plugin={adding.plugin} onClose={close}>
            <adding.thing.Add onClose={close} />
          </PluginDialog>
        )}
      </DialogPresence>
    </VitalsContext>
  );
}

function ServerThings({ children }: SettingsThingsProps) {
  const { servers, away } = useServers();
  return children([
    ...servers.map(({ provider: { id, name, made } }) => ({
      key: id,
      title: name,
      detail: Plural.count(made, "environment"),
    })),
    ...away.map(({ plugin, name }) => ({ key: awayKey(plugin), title: name })),
  ]);
}

/** With what the kinds of servers are found by. */
export const environmentServersPage = (contributed: ReadonlyArray<Contributed>): OwnPage => ({
  name: "environment-providers",
  title: TITLE,
  icon: BoxesIcon,
  words: [
    "sandbox vm virtual machine server",
    ...addedTo(contributed, Kinds).map(({ thing: { title, words = "" } }) => `${title} ${words}`),
  ].join(" "),
  Things: ServerThings,
  body: EnvironmentServers,
});
