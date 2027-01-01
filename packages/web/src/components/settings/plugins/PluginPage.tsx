import { useGeneralSettings } from "@loft/client/queries/settings";
import type { PluginId, PluginInfo } from "@loft/domain/Plugin";
import type { Source } from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import { isWebAddress } from "@loft/domain/webAddress";
import type { AddressOption } from "@loft/plugin/client/Addresses";
import { Button } from "@loft/ui/button";
import { MenuButton, tidied } from "@loft/ui/ContextMenu";
import { DialogPresence } from "@loft/ui/dialogs";
import { Input } from "@loft/ui/input";
import { Problem } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { EllipsisIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { ADDRESSES, addressesOf, addressPart, iconOf, placesOf } from "#/components/settings/plugins/ofPlugin.ts";
import { isLasting, removal, removeLabel, usePluginRow } from "#/components/settings/plugins/pluginRow.tsx";
import { usePlugins } from "#/plugins/plugins.ts";

/** The plugin itself, and where else in the settings it has something. */
function Itself({ info }: { readonly info: PluginInfo }) {
  const { contributed } = usePlugins();
  const { error, state, control, entries, more, dialogs } = usePluginRow();
  const openSettings = useOpenSettings();
  const [isRemoving, setIsRemoving] = useState(false);
  const { id, name, description } = info;
  const inMenu = tidied([
    ...entries(info),
    "separator",
    !isLasting(info) && {
      label: removeLabel(info),
      icon: Trash2Icon,
      destructive: true,
      onSelect: () => {
        setIsRemoving(true);
      },
    },
  ]);
  return (
    <>
      <SettingsSection id={null} title={name}>
        <SettingsRow
          id={null}
          title={name}
          icon={iconOf(id, contributed)}
          description={description}
          state={state(info)}
          control={
            <>
              {control(info)}
              {inMenu.length > 0 && (
                <MenuButton
                  entries={inMenu}
                  render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${name}`} />}
                >
                  <EllipsisIcon />
                </MenuButton>
              )}
            </>
          }
        >
          {more(info)}
        </SettingsRow>
        {placesOf(id, contributed).map(({ section, row, title, icon, of }) => (
          <SettingsRow
            key={section}
            id={null}
            title={title}
            icon={icon}
            description={of}
            onOpen={() => {
              openSettings(section, row);
            }}
          />
        ))}
      </SettingsSection>
      <Problem error={error} />
      {dialogs}
      <DialogPresence>
        {isRemoving
          ? removal(info, () => {
              setIsRemoving(false);
            })
          : undefined}
      </DialogPresence>
    </>
  );
}

interface AddressRowProps {
  readonly address: AddressOption;
  readonly said: string;
  readonly from: Source | undefined;
  /** None where it is empty. */
  readonly onSay: (address: string | undefined) => void;
}

function AddressRow({ address, said, from, onSay }: AddressRowProps) {
  const [isWrong, setIsWrong] = useState(false);
  return (
    <SettingsRow
      {...addressPart(address)}
      from={from}
      says={[said]}
      control={
        <Input
          // Saved when a person is done with it, and shown again as it was saved.
          key={said}
          className="w-72 max-w-full"
          aria-label={address.title}
          aria-invalid={isWrong || undefined}
          name={address.name}
          inputMode="url"
          placeholder={address.usual}
          defaultValue={said}
          onKeyDown={({ key, currentTarget }) => {
            if (key === "Enter") {
              currentTarget.blur();
            }
          }}
          onBlur={({ currentTarget }) => {
            const entered = currentTarget.value.trim();
            const isFine = entered === "" || isWebAddress(entered);
            setIsWrong(!isFine);
            if (isFine && entered !== said) {
              onSay(entered === "" ? undefined : entered);
            }
          }}
        />
      }
    >
      {isWrong && <Problem error={{ message: "Enter a full address, such as https://mirror.example.com" }} />}
    </SettingsRow>
  );
}

/** Where the plugin gets things from, for all of this Loft. */
function AddressRows({ addresses }: { readonly addresses: ReadonlyArray<AddressOption> }) {
  const { shown, inherited, change, problem } = useGeneralSettings();
  const { pluginOptions = {} } = shown;
  return (
    <>
      <SettingsSection {...ADDRESSES}>
        {addresses.map((address) => {
          const above =
            pluginOptions[address.name] === undefined ? inherited.pluginOptions.get(address.name) : undefined;
          const said = pluginOptions[address.name] ?? above?.value;
          return (
            <AddressRow
              key={address.name}
              address={address}
              from={above?.source}
              said={typeof said === "string" ? said : ""}
              onSay={(entered) => {
                change({ ...shown, pluginOptions: withSaid(pluginOptions, { [address.name]: entered }) });
              }}
            />
          );
        })}
      </SettingsSection>
      <Problem error={problem} />
    </>
  );
}

/** What a plugin is, and what is set of it. Its own blocks come below. */
export function PluginPage({ id }: { readonly id: PluginId }) {
  const { infos = [], contributed } = usePlugins();
  const isSearched = useIsSearched();
  const info = infos.find((one) => one.id === id);
  const addresses = addressesOf(id, contributed);
  return (
    <>
      {/* A search finds the plugin among all of them, and what it has elsewhere there. */}
      {info !== undefined && !isSearched && <Itself info={info} />}
      {addresses.length > 0 && <AddressRows addresses={addresses} />}
    </>
  );
}
