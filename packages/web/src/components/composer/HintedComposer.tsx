import { MessageDraft } from "@loft/client/message/drafts";
import type { ThreadId } from "@loft/domain/Thread";
import { useDraft } from "@loft/plugin/client/view";
import { Hints } from "@loft/plugin/web/Hints";
import type { HintProps } from "@loft/plugin/web/Hints";
import { usePageInSight } from "@loft/ui/usePageInSight";
import { useLayoutEffect, useState } from "react";
import type { ComponentType, ReactNode } from "react";

import { Composer } from "#/components/composer/Composer.tsx";
import type { ComposerProps } from "#/components/composer/Composer.tsx";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { useInFront } from "#/dock/panel.ts";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";

interface NestedProps extends HintProps {
  readonly all: ReturnType<typeof addedTo<Hints, ComponentType<HintProps>>>;
}

/** The first that has one is shown, and one that breaks has none. */
function Nested({ all, children, ...of }: NestedProps): ReactNode {
  const [first, ...rest] = all;
  if (first === undefined) {
    return children(undefined);
  }
  const { plugin, key, thing: Hint } = first;
  const others = (before: string | undefined) => (
    <Nested all={rest} {...of} isWanted={of.isWanted && before === undefined}>
      {(after) => children(before ?? after)}
    </Nested>
  );
  return (
    <PluginBoundary key={key} plugin={plugin} instead={others(undefined)}>
      <Hint {...of}>{others}</Hint>
    </PluginBoundary>
  );
}

/** The field stands beside the plugins, and not within: it would be made anew as one of them comes or goes. */
function Telling({ hint, tell }: { readonly hint: string | undefined; readonly tell: (hint?: string) => void }) {
  useLayoutEffect(() => {
    tell(hint);
  }, [hint, tell]);
  return null;
}

interface HintedComposerProps extends ComposerProps {
  readonly threadId: ThreadId;
  /** The last place in the thread. */
  readonly at: number;
  /** Whether its agent is done, and the field is for the next message. */
  readonly isAtEnd: boolean;
}

/** The message field of a thread, with what plugins think that the person writes next. */
export function HintedComposer({ at, isAtEnd, onSend, ...composer }: HintedComposerProps) {
  const { threadId, draft } = composer;
  const { contributed } = usePlugins();
  const isSeen = [useInFront(), usePageInSight()].every(Boolean);
  const [written] = useDraft(draft, MessageDraft);
  /** Where the last message was sent: until the thread goes on, its hint would come up again. */
  const [sentAt, setSentAt] = useState<number>();
  const [hint, setHint] = useState<string>();
  return (
    <>
      <Nested
        all={addedTo(contributed, Hints)}
        threadId={threadId}
        at={at}
        isWanted={isAtEnd && isSeen && written === undefined && sentAt !== at}
      >
        {(found) => <Telling hint={found} tell={setHint} />}
      </Nested>
      <Composer
        {...composer}
        hint={hint}
        onSend={(message, sent) => {
          setSentAt(at);
          return onSend(message, sent);
        }}
      />
    </>
  );
}
