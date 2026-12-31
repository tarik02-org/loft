import type { PluginInfo } from "@loft/domain/Plugin";
import { pluginPageId } from "@loft/domain/SettingsPlace";
import { settingsParts } from "@loft/domain/SettingsPart";
import { Things } from "@loft/ui/Things";
import { PuzzleIcon } from "lucide-react";

import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { AddPluginDialog } from "#/components/settings/AddPluginDialog.tsx";
import { isLasting, removal, removeLabel, usePluginRow } from "#/components/settings/plugins/pluginRow.tsx";
import { usePlugins } from "#/plugins/plugins.ts";
import { distrustPublisher } from "@loft/client/plugins/plugins";

const PARTS = settingsParts({
  publishers: {
    title: "Publishers",
    description: "You trust plugins signed with their keys.",
    words: "signed signature key trust plugin",
  },
});

/** Whose plugins are here, and may come by themselves. */
const publishersOf = (infos: ReadonlyArray<PluginInfo>) => {
  const theirs = Map.groupBy(
    infos.flatMap(({ name, signer }) =>
      signer?._tag === "Publisher" && signer.name !== null
        ? [{ plugin: name, name: signer.name, fingerprint: signer.fingerprint }]
        : [],
    ),
    ({ fingerprint }) => fingerprint,
  );
  return [...theirs].flatMap(([fingerprint, all]) =>
    all.slice(0, 1).map(({ name }) => ({ fingerprint, name, plugins: all.map(({ plugin }) => plugin).join(", ") })),
  );
};

function Publishers({ infos }: { readonly infos: ReadonlyArray<PluginInfo> }) {
  const publishers = publishersOf(infos);
  return (
    publishers.length > 0 && (
      <Things
        {...PARTS.publishers}
        empty={null}
        opens={() => "nothing"}
        things={publishers}
        keyOf={({ fingerprint }) => fingerprint}
        nameOf={({ name }) => name}
        detail={({ fingerprint, plugins }) => `${plugins} · ${fingerprint}`}
        warning={({ plugins }) => `${plugins} stays, but no longer updates automatically.`}
        onRemove={({ fingerprint }) => distrustPublisher(fingerprint)}
      />
    )
  );
}

/** Which plugins there are. Each leads to its page. */
function Plugins() {
  const { infos = [] } = usePlugins();
  const { error, state, control, entries, more, dialogs } = usePluginRow();
  const openSettings = useOpenSettings();
  return (
    <>
      <Things
        id={null}
        title="Plugins"
        description="Parts of Loft you can turn off."
        learnMore="Turning a plugin off hides its tools and tabs. Its data stays until you delete it."
        empty="No plugins."
        things={infos}
        error={error}
        dialog={(_plugin, onClose) => <AddPluginDialog onClose={onClose} />}
        onOpen={({ id }) => {
          openSettings(pluginPageId(id));
        }}
        keyOf={({ id }) => id}
        nameOf={({ name }) => name}
        detail={({ description }) => description}
        state={state}
        control={control}
        entries={entries}
        more={more}
        removeLabel={removeLabel}
        isLasting={isLasting}
        removal={removal}
      />
      <Publishers infos={infos} />
      {dialogs}
    </>
  );
}

export const pluginsPage: OwnPage = {
  name: "plugins",
  title: "Plugins",
  icon: PuzzleIcon,
  words: "extensions add-ons turn on off update github",
  parts: [PARTS.publishers],
  Things: thingsOf(usePlugins, ({ infos = [] }) => [
    ...infos.map(({ id, name, description }) => ({ key: id, title: name, words: description })),
    ...publishersOf(infos).map(({ fingerprint, name, plugins }) => ({
      key: fingerprint,
      title: name,
      words: `${plugins} ${fingerprint}`,
    })),
  ]),
  body: Plugins,
};
