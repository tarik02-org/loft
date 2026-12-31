import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import * as FileSize from "@loft/utils/FileSize";
import type { PluginData, PluginInfo } from "@loft/domain/Plugin";
import { Button } from "@loft/ui/button";
import { ViewDialog } from "@loft/ui/dialogs";
import { Spinner } from "@loft/ui/spinner";
import * as Plural from "@loft/utils/Plural";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { erasePlugin, pluginData } from "@loft/client/plugins/plugins";
import { KEYS } from "@loft/client/connection/keys";

/** What goes, a line for each thing there is of the plugin. */
const goes = ({ tables, size, items, threads, agents, choices }: PluginData): ReadonlyArray<string> => [
  ...(tables === 0
    ? []
    : [
        `Everything it has stored, including its accounts and lists: ${Plural.count(tables, "table")}, ${FileSize.say(size)}`,
      ]),
  ...(items === 0
    ? []
    : [
        `Its details on ${Plural.count(items, "entry", "entries")} in ${Plural.count(threads, "thread")}. The plain text of those entries stays`,
      ]),
  ...(agents === 0
    ? []
    : [
        `What it remembers for agents in ${Plural.count(agents, "thread")}. They continue from the visible thread, and rereading it makes the next message cost more`,
      ]),
  ...(choices === 0 ? [] : ["Your settings for it"]),
];

/** Deletes what a plugin has kept, once it was asked twice. */
export function ErasePluginDialog({ plugin, onClose }: { readonly plugin: PluginInfo; readonly onClose: () => void }) {
  const { id, name } = plugin;
  const { data, error } = useQuery({ queryKey: [...KEYS.pluginData, id], queryFn: () => pluginData(id), gcTime: 0 });
  const [isSure, setIsSure] = useState(false);
  const erase = useChanging(() => erasePlugin(id), { onSuccess: onClose });
  const lines = data === undefined ? [] : goes(data);
  const problem = erase.error ?? error;
  const { environments = [] } = data ?? {};
  const isErasable = lines.length > 0 && environments.length === 0;
  return (
    <ViewDialog
      title={isSure ? `Really delete the data of “${name}”?` : `Delete the data of “${name}”`}
      description={
        isSure
          ? "This can't be undone, even if you turn the plugin on again."
          : data !== undefined && lines.length === 0
            ? "It has no data."
            : environments.length > 0
              ? "You can't delete it yet: sandboxes it made still exist, and nothing else can manage them."
              : "The plugin itself stays, turned off. This is deleted:"
      }
      className="gap-7"
      error={problem}
      closing={isErasable ? "Cancel" : "Close"}
      actions={
        isErasable && (
          <Button
            // Another button, so that a double click is not both answers.
            key={String(isSure)}
            variant={isSure ? "destructive" : "destructive-outline"}
            isBusy={erase.isPending}
            onClick={() => {
              if (isSure) {
                erase.mutate(undefined, { failed: SHOWN_HERE });
              } else {
                setIsSure(true);
              }
            }}
          >
            {isSure ? "Delete for good" : "Delete…"}
          </Button>
        )
      }
      onClose={onClose}
    >
      {data === undefined && error === null && <Spinner tone="muted" />}
      {environments.length > 0 && (
        <p>Turn the plugin on, delete them under Environments, then come back: {environments.join(", ")}.</p>
      )}
      {isErasable && (
        <ul className="grid list-disc gap-1.5 ps-5">
          {lines.map((line) => (
            <li key={line}>{line}.</li>
          ))}
        </ul>
      )}
      {isErasable && plugin.leaves !== null && <p>{plugin.leaves}</p>}
      {isErasable && (
        <p className="text-xs text-muted-foreground">
          Credentials stay in the keychain, and rules about its tools stay in your policies.
        </p>
      )}
    </ViewDialog>
  );
}
