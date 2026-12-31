import { whileChanging } from "@loft/client/finding/changing";
import type { PluginId } from "@loft/domain/Plugin";
import type { Thread } from "@loft/domain/Thread";
import type { Entry } from "@loft/plugin/web/Entries";

import { press, useRunOf } from "#/components/plugins/pressed.ts";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";

interface AddedToThread {
  readonly plugin: PluginId;
  readonly thing: Extract<Entry, { readonly at: "thread" }>;
}

/** Does what a plugin has for a thread. The rows of the thread show that it goes on until it is over. */
export function usePressOnThread() {
  const ask = useAsk();
  const runOf = useRunOf();
  return ({ plugin, thing }: AddedToThread, thread: Thread): void => {
    press(thing, {
      name: "thread",
      about: thread,
      start: (run) => {
        runOf(run, thing, (doing) => whileChanging(thread.id, doing));
      },
      show: (draw) => {
        ask({ kind: "ofPlugin", plugin, draw });
      },
    });
  };
}
