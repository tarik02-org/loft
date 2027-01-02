import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { useOffers } from "@loft/plugin/client/Command";
import type { CommandOffers } from "@loft/plugin/client/Command";
import { CommandsContext } from "@loft/plugin/host/clientContexts";
import { addedAt } from "@loft/plugin/host/contributed";
import { Blocks } from "@loft/plugin/web/Blocks";
import { Entries } from "@loft/plugin/web/Entries";
import { useContext, useMemo } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { usePressOnThread } from "#/components/plugins/usePressOnThread.ts";
import { useConversation } from "#/dock/panel.ts";
import { usePlugins } from "#/plugins/plugins.ts";

interface PluginControlsProps {
  readonly thread: Thread;
  readonly project: Project;
}

const OfPlugins = ({
  at,
  ...props
}: PluginControlsProps & { readonly at: "thread.controls" | "thread.open" | "thread.row" }) =>
  addedAt(usePlugins().contributed, Blocks, at).map(({ plugin, key, thing }) => (
    <PluginBoundary key={key} plugin={plugin} instead={null}>
      <thing.body {...props} />
    </PluginBoundary>
  ));

/** What plugins show under a thread's message field. */
export const PluginControls = (props: PluginControlsProps) => <OfPlugins at="thread.controls" {...props} />;

/** What they have running while a thread is open. Their commands are for that one, and count while it is in sight. */
export function PluginsOfThread(props: PluginControlsProps) {
  const commands = useContext(CommandsContext);
  const { isInSight } = useConversation();

  const here = useMemo(
    (): CommandOffers | undefined =>
      commands && {
        ...commands,
        offer: (id, offer) =>
          commands.offer(id, () => {
            const one = offer();
            return one && { ...one, when: () => isInSight() && one.when() };
          }),
      },
    [commands, isInSight],
  );

  return (
    <CommandsContext value={here}>
      <OfPlugins at="thread.open" {...props} />
      <EntryCommands thread={props.thread} />
    </CommandsContext>
  );
}

/** The commands of what they do with a thread. */
function EntryCommands({ thread }: Pick<PluginControlsProps, "thread">) {
  const pressOf = usePressOnThread();
  const entries = addedAt(usePlugins().contributed, Entries, "thread");

  useOffers(
    Object.fromEntries(
      entries.flatMap((entry) =>
        entry.thing.command === undefined || entry.thing.isFor?.(thread) === false
          ? []
          : [
              [
                entry.thing.command.id,
                () => {
                  pressOf(entry, thread);
                },
              ],
            ],
      ),
    ),
  );

  return null;
}

/** What they show in its row. */
export const PluginMarks = (props: PluginControlsProps) => <OfPlugins at="thread.row" {...props} />;
