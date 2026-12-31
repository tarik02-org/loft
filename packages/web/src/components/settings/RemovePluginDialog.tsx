import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import { pluginData, removePlugin } from "@loft/client/plugins/plugins";
import { KEYS } from "@loft/client/connection/keys";
import type { PluginInfo } from "@loft/domain/Plugin";
import { Button } from "@loft/ui/button";
import { ViewDialog } from "@loft/ui/dialogs";
import { SwitchField } from "@loft/ui/fields";
import * as FileSize from "@loft/utils/FileSize";
import * as Plural from "@loft/utils/Plural";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

/** Takes away a plugin that did not come with Loft. The one that did and is back then goes on with the data. */
export function RemovePluginDialog({
  plugin: { id, name, version, inPlaceOf },
  onClose,
}: {
  readonly plugin: PluginInfo;
  readonly onClose: () => void;
}) {
  const { data } = useQuery({ queryKey: [...KEYS.pluginData, id], queryFn: () => pluginData(id), gcTime: 0 });
  const [withData, setWithData] = useState(false);
  const remove = useChanging(() => removePlugin(id, withData), { onSuccess: onClose });
  const isAway = inPlaceOf === undefined;
  const has = isAway && data !== undefined && data.tables + data.items + data.agents + data.choices > 0;
  return (
    <ViewDialog
      title={isAway ? `Remove “${name}”?` : `Go back to the ${inPlaceOf} that came with Loft?`}
      description={
        isAway
          ? "Its tools and tabs disappear. You can add it again later."
          : `“${name}” ${version} is removed. Its data stays.`
      }
      error={remove.error}
      closing="Cancel"
      actions={
        <Button
          variant={isAway ? "destructive" : "default"}
          isBusy={remove.isPending}
          onClick={() => {
            remove.mutate(undefined, { failed: SHOWN_HERE });
          }}
        >
          {isAway ? "Remove" : "Go back"}
        </Button>
      }
      onClose={onClose}
    >
      {has && (
        <SwitchField
          label="Delete its data too"
          hint={[
            `${Plural.count(data.tables, "table")}, ${FileSize.say(data.size)}`,
            ...(data.items === 0
              ? []
              : [`and its details on ${Plural.count(data.items, "entry", "entries")} in threads`]),
          ].join(", ")}
          checked={withData}
          onChange={setWithData}
        />
      )}
    </ViewDialog>
  );
}
