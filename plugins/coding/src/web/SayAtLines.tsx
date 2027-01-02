import { withPlainMentions } from "@loft/domain/Mention";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import type { DraftLineComment } from "@loft/plugin/client/lineComments";
import { Button } from "@loft/ui/button";

import { useSay } from "../client/coding.ts";
import { useReviewDraft } from "../client/reviewing.ts";
import type { CodePlace, Pull } from "../contract/Forge.ts";
import { codePlaceOf } from "../contract/codePlace.ts";

interface SayAtLinesProps {
  readonly pull: Pull;
  readonly comment: DraftLineComment;
  /** What the file was called. */
  readonly from: CodePlace["from"];
  readonly onDone: () => void;
}

/** Says a comment on lines, or on a file, where all who read the pull request see it: now, or with the review. */
export function SayAtLines({ pull: { ref, commit }, comment, from, onDone }: SayAtLinesProps) {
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
          add(comment, { commit, from });
          onDone();
        }}
      >
        Add to review
      </Button>
    </>
  );
}
