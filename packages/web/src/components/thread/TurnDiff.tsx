import type { TurnDiffTab } from "@loft/client/tabs/tabParams";
import { pathOfChange, useTurnDiff } from "@loft/client/thread/turnDiff";
import type { ChangedFile as TurnChange } from "@loft/client/timeline/row";
import { renderMention } from "@loft/domain/Mention";
import type { ChangedFile, Patch } from "@loft/domain/Repository";
import type { Loaded } from "@loft/domain/changes";
import { useWanted } from "@loft/plugin/client/wanted";
import { ChangesPane } from "@loft/plugin/kit/ChangesPane";
import { loadedFrom, patchOfEdits } from "@loft/ui/patch";
import { useMemo } from "react";

import { wantedTurnFile } from "#/dock/wanted.ts";

interface Props {
  readonly address: typeof TurnDiffTab.Type;
  readonly tab: string;
  readonly shown: boolean;
}

export function TurnDiff({ address, tab, shown }: Props) {
  const { files: saved, edits, missing, error } = useTurnDiff(address);
  const wanted = useWanted(wantedTurnFile, tab);

  const pane = useMemo(() => {
    const loaded = new Map<string, Loaded>();
    const files: Array<ChangedFile> = [];
    const add = (change: TurnChange, patch: Patch) => {
      const path = pathOfChange(change);
      const kind = patch.text.includes("\nnew file mode ")
        ? "Added"
        : patch.text.includes("\ndeleted file mode ")
          ? "Deleted"
          : "Modified";
      const file: ChangedFile = { path, kind, from: null, added: change.added, removed: change.removed };
      files.push(file);
      loaded.set(path, loadedFrom(file, patch));
    };

    for (const file of saved ?? []) {
      add(file, file);
    }
    for (const { file, changes } of edits ?? []) {
      add(file, patchOfEdits(changes));
    }
    return { files, loaded };
  }, [saved, edits]);

  const { threadId, first, ordinal } = address;
  const mention = renderMention({ kind: "message", id: `${threadId}/${first}`, label: `Turn ${ordinal}` });
  const problem = missing ? "This turn is no longer here." : error?.message;

  return (
    <div className="flex size-full flex-col bg-background">
      <ChangesPane
        of={{ _tag: "Mentioned", mention }}
        files={edits === undefined && (error === null || pane.files.length === 0) ? undefined : pane.files}
        loaded={pane.loaded}
        nothing="No files changed in this turn."
        problem={problem}
        wanted={
          shown && wanted?.last === address.last
            ? { path: wanted.path, done: () => wantedTurnFile.done(tab, wanted) }
            : undefined
        }
      />
    </div>
  );
}
