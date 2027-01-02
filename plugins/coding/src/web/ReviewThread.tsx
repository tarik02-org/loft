import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useViewSet } from "@loft/plugin/client/view";
import { useMessage } from "@loft/plugin/client/Message";
import { useStart } from "@loft/plugin/client/start";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Problem } from "@loft/ui/notes";
import { Button } from "@loft/ui/button";
import { later } from "@loft/ui/later";
import * as Plural from "@loft/utils/Plural";
import { CircleCheckIcon } from "lucide-react";
import { Suspense, useState } from "react";

import { useForgeOf, useResolve } from "../client/coding.ts";
import { nameOf } from "../contract/Forge.ts";
import type { Pull } from "../contract/Forge.ts";
import { withoutPlace } from "../contract/placeWords.ts";
import { CommentForm } from "./CommentForm.tsx";
import { CommentRow } from "./CommentRow.tsx";
import { ThreadHead } from "./ThreadHead.tsx";
import { fixThread } from "../client/fixes.ts";
import { OF_FINGERS } from "./presentation.tsx";
import { loginOf } from "../client/words.ts";
import type { Discussion } from "../client/reviews.ts";

// What draws code is large, and most pull requests have no thread.
const ThreadPiece = later(() => import("./ThreadPiece.tsx").then((file) => file.ThreadPiece));

interface ReviewThreadProps {
  readonly pull: Pull;
  readonly thread: Discussion;
}

const saidFirst = ({ place, comments: [first] }: Discussion) =>
  place === undefined ? (first?.body ?? "") : withoutPlace(first?.body ?? "");

/** A thread of a review by itself, with the code that it is about. */
export const ThreadCard = ({ pull, thread }: ReviewThreadProps) => (
  <section
    aria-label={`About ${thread.path}`}
    data-anchor={`thread ${thread.id}`}
    className="overflow-clip rounded-lg border border-border"
  >
    <Suspense fallback={<ThreadHead thread={thread} />}>
      <ThreadPiece pull={pull} thread={thread} />
    </Suspense>
    <div className="border-t border-border/60">
      <Comments pull={pull} thread={thread} />
    </div>
  </section>
);

/** The same right under its line, or under the heading of its file. One that is settled is a line itself, until somebody wants to read it. */
export function ThreadAtLine({ pull, thread }: ReviewThreadProps) {
  const opened = useViewSet("threads/open");
  const isOpen = !thread.isResolved || opened.has(thread.id);
  const [first, ...answers] = thread.comments;
  return (
    <>
      {thread.isResolved && first !== undefined && (
        <button
          type="button"
          aria-expanded={isOpen}
          className="flex h-8 w-full min-w-0 max-md:h-11 cursor-pointer items-center gap-2 px-3 text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={() => {
            opened.toggle(thread.id);
          }}
        >
          <CircleCheckIcon aria-label="Resolved" className="size-3.5 shrink-0 text-success-foreground" />
          <span className="shrink-0 font-medium">{loginOf(first.author)}</span>
          <span className="min-w-0 flex-1 truncate">{saidFirst(thread)}</span>
          {answers.length > 0 && <span className="shrink-0">{Plural.count(answers.length, "reply", "replies")}</span>}
          <FoldChevron isOpen={isOpen} points="down" className="size-3.5 shrink-0" />
        </button>
      )}
      {isOpen && <Comments pull={pull} thread={thread} />}
    </>
  );
}

function Comments({ pull: { ref }, thread }: ReviewThreadProps) {
  const { quote } = useMessage();
  const start = useStart();
  const { forge } = useForgeOf(ref);
  const resolve = useResolve();
  const answering = useViewSet("comments/answering");
  const isAnswering = answering.has(thread.id);
  /** Somebody has just begun to answer, and did not come back to it. */
  const [isFresh, setIsFresh] = useState(false);
  const [first, ...answers] = thread.comments;
  return (
    first !== undefined && (
      <>
        <CommentRow of={ref} comment={first} text={saidFirst(thread)}>
          <span className="flex shrink-0 items-center gap-1">
            <Button
              size="xs"
              variant="ghost-muted"
              className={OF_FINGERS}
              disabled={resolve.isPending}
              onClick={() => {
                resolve.mutate({ ref, discussion: thread.id, isResolved: !thread.isResolved }, { failed: SHOWN_HERE });
              }}
            >
              {thread.isResolved ? "Reopen" : "Resolve"}
            </Button>
            {!isAnswering && (
              <Button
                size="xs"
                variant="outline"
                className={OF_FINGERS}
                onClick={() => {
                  setIsFresh(true);
                  answering.toggle(thread.id);
                }}
              >
                Reply
              </Button>
            )}
            {!thread.isResolved && (
              <Button
                size="xs"
                variant="outline"
                className={OF_FINGERS}
                onClick={() => {
                  start(quote(fixThread(nameOf(ref, forge), thread)));
                }}
              >
                Fix
              </Button>
            )}
          </span>
        </CommentRow>
        <Problem error={resolve.error} />
        {answers.map((comment) => (
          <CommentRow key={comment.id} of={ref} comment={comment} />
        ))}
        {isAnswering && (
          <div className="px-3 pb-3">
            <CommentForm
              of={ref}
              discussion={thread.id}
              placeholder="Reply"
              isFresh={isFresh}
              onDone={() => {
                answering.toggle(thread.id);
              }}
            />
          </div>
        )}
      </>
    )
  );
}
