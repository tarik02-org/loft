import { PluginId } from "@loft/domain/Plugin";
import type { Project } from "@loft/domain/Project";
import type { Reference } from "@loft/domain/Reference";
import type { Thread } from "@loft/domain/Thread";
import { useView } from "@loft/plugin/client/view";
import { DialogPresence } from "@loft/ui/dialogs";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { press, useRunOf } from "#/components/plugins/pressed.ts";
import type { DrawDialog } from "#/components/plugins/pressed.ts";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { useMessageMarks } from "#/components/timeline/passages.ts";
import type { ListedPassage } from "#/components/timeline/passages.ts";

const Opened = Schema.NullOr(Schema.Struct({ plugin: PluginId, id: Schema.String }));

/** What a person does with a passage of a thread, and what a mark at a message has led them to. */
export function usePassageDialogs(thread: Thread, project: Project) {
  const marks = useMessageMarks();
  const [opened, open] = useView("marked", Opened, null);
  const [begun, begin] = useState<{ readonly plugin: PluginId; readonly draw: DrawDialog }>();
  const runOf = useRunOf();
  const mark = marks.find(({ plugin }) => plugin === opened?.plugin);
  const onClose = () => {
    open(null);
    begin(undefined);
  };
  return {
    goOnWith: ({ plugin, thing }: ListedPassage, reference: Reference) => {
      press(thing, {
        name: "passage",
        about: { reference, thread, project },
        start: (run) => {
          runOf(run, thing);
        },
        show: (draw) => {
          begin({ plugin, draw });
        },
      });
    },
    openMarked: (plugin: PluginId, id: string) => {
      open({ plugin, id });
    },
    dialog: (
      <DialogPresence>
        {begun !== undefined ? (
          <PluginBoundary plugin={begun.plugin} instead={null}>
            {begun.draw(onClose)}
          </PluginBoundary>
        ) : opened === null || mark === undefined ? undefined : (
          <PluginBoundary plugin={mark.plugin} instead={null}>
            <mark.thing.Dialog thread={thread} project={project} id={opened.id} onClose={onClose} />
          </PluginBoundary>
        )}
      </DialogPresence>
    ),
  };
}
