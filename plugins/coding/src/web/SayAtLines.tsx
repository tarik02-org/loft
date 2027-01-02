import { withPlainMentions } from "@loft/domain/Mention";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import type { DraftLineComment } from "@loft/plugin/client/lineComments";
import { Button } from "@loft/ui/button";

import { useSay } from "../client/coding.ts";
import { pictureIn, useReviewDraft } from "../client/reviewing.ts";
import type { Pull, PullFile } from "../contract/Forge.ts";
import { codePlaceOf } from "../contract/codePlace.ts";

interface SayAtLinesProps {
  readonly pull: Pull;
  readonly comment: DraftLineComment;
  /** As the changes have it. */
  readonly file: PullFile | undefined;
  readonly onDone: () => void;
}

/** Says a comment on lines, or on a file, where all who read the pull request see it: now, or with the review. */
export function SayAtLines({ pull: { ref, commit }, comment, file, onDone }: SayAtLinesProps) {
  const from = file?.from ?? null;
  const say = useSay();
  const { add } = useReviewDraft(ref);
  return (
    <>
      {say.error !== null && (
        <p role="alert" className="basis-full text-xs text-error-foreground">
          {say.error.message}
        </p>
      )}
      <Button
        size="xs"
        variant="outline"
        disabled={say.isPending}
        // As the field loses the focus, the keyboard would go and take the button away.
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onClick={() => {
          say.mutate(
            { ref, body: withPlainMentions(comment.comment).trim(), code: codePlaceOf(comment, { commit, from }) },
            { failed: SHOWN_HERE, onSuccess: onDone },
          );
        }}
      >
        {say.isPending ? "Sending…" : "Comment"}
      </Button>
      <Button
        size="xs"
        variant="outline"
        disabled={say.isPending}
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onClick={() => {
          const picture = comment._tag === "Place" ? pictureIn(file, comment.place.side) : undefined;
          add(comment, { commit, from, ...(picture === undefined ? {} : { picture }) });
          onDone();
        }}
      >
        Add to review
      </Button>
    </>
  );
}
