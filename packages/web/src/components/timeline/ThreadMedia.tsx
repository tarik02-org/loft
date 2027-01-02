import { mediaOf } from "@loft/client/queries/threads";
import { useThreadId } from "@loft/client/thread/longParts";
import { wantedInThread } from "@loft/client/thread/wanted";
import { useStart } from "@loft/plugin/client/start";
import { MediaGroup } from "@loft/ui/media";
import * as Effect from "effect/Effect";
import type { ReactNode } from "react";

import { useAttachedMedia } from "#/components/timeline/useAttachedMedia.ts";

/** Around a conversation: who opens one of its pictures or videos goes on to all others, also where it is not read yet. */
export function ThreadMedia({ children }: { readonly children: ReactNode }) {
  const threadId = useThreadId();
  const start = useStart();
  const asMedia = useAttachedMedia();
  return (
    <MediaGroup
      all={(tell) => {
        start(
          mediaOf(threadId).pipe(
            Effect.map((files) => {
              tell(
                files.flatMap(({ place, file }) => {
                  const media = asMedia(file);
                  const goTo = () => {
                    wantedInThread.want(threadId, { place, words: [] });
                  };
                  return media === undefined ? [] : [{ ...media, goTo }];
                }),
              );
            }),
            // Without the server there are those that are on the page.
            Effect.ignore,
          ),
        );
      }}
    >
      {children}
    </MediaGroup>
  );
}
