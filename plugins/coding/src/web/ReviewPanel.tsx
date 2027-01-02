import { LINES } from "@loft/plugin/client/lineComments";
import { useCommand } from "@loft/plugin/client/Command";
import { useStart } from "@loft/plugin/client/start";
import { tell } from "@loft/plugin/client/tell";
import { OtherDraft } from "@loft/plugin/kit/OtherDraft";
import { useLines } from "@loft/plugin/web/Lines";
import { commentedLabel } from "@loft/domain/LineComment";
import { Button, InlineButton } from "@loft/ui/button";
import { RadioRow, Radios } from "@loft/ui/radios";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Plural from "@loft/utils/Plural";
import * as Effect from "effect/Effect";
import { CircleCheckIcon, CircleIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useForgeOf, useRights, useSendReview } from "../client/coding.ts";
import { SEND_COMMENT } from "../client/commands.ts";
import { toSend, useReviewDraft } from "../client/reviewing.ts";
import type { Pending } from "../client/reviewing.ts";
import { isForgeProblem } from "../contract/Forge.ts";
import type { Pull, Verdict } from "../contract/Forge.ts";
import { MarkdownField } from "./MarkdownField.tsx";
import { OF_FINGERS } from "./presentation.tsx";
import { usePlaced } from "./usePlaced.ts";

const VERDICTS: Readonly<Record<Verdict, { readonly label: string; readonly means: string }>> = {
  comment: { label: "Comment", means: "Without a verdict" },
  approve: { label: "Approve", means: "Fine to merge" },
  requestChanges: { label: "Request changes", means: "Holds up the merge" },
};

interface ReviewPanelProps {
  readonly pull: Pull;
  readonly onDone: () => void;
}

/** What one thinks of all of it, with the comments on code that were gathered for that. Nobody sees any of it before. */
export function ReviewPanel({ pull, onDone }: ReviewPanelProps) {
  const { ref } = pull;
  const draft = useReviewDraft(ref);
  const { review, name } = draft;
  const { forge } = useForgeOf(ref);
  const { isOwn } = useRights(pull);
  const send = useSendReview();
  const start = useStart();
  const { wanted: wantedLines } = useLines();
  const placed = usePlaced(pull, review.comments);
  const [refused, setRefused] = useState<ReadonlyArray<string>>([]);
  const form = useRef<HTMLFormElement>(null);

  const there = forge?.reviews ?? { verdicts: ["comment"], ofOwn: ["comment"] };
  const offered = isOwn ? there.ofOwn : there.verdicts;
  const verdict = offered.find((one) => one === review.verdict) ?? "comment";
  const isSomething = verdict === "approve" || review.body.trim() !== "" || review.comments.length > 0;

  const submit = () => {
    if (!isSomething || send.isPending || placed === undefined) {
      return;
    }
    setRefused([]);
    start(
      send.run(toSend(pull, { ...review, verdict }, placed)).pipe(
        Effect.tap((sent) =>
          Effect.sync(() => {
            draft.sent(
              review,
              sent,
              placed.placed.map(({ key }) => key),
            );
            setRefused(sent.refused);
            if (sent.refused.length === 0) {
              onDone();
            }
          }),
        ),
        tell(({ refused: left }) => (left.length === 0 ? "Review sent" : undefined)),
        // The panel says it.
        Effect.ignore,
      ),
    );
  };
  useCommand(SEND_COMMENT, submit, { when: () => form.current?.contains(document.activeElement) === true });

  const isGone = (one: Pending) => placed?.gone.some(({ key }) => key === one.key) === true;
  return (
    <form
      ref={form}
      aria-label="Review"
      className="grid min-w-0 gap-3 text-xs max-md:text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <MarkdownField
        of={ref}
        size="sm"
        aria-label="What you think of it"
        placeholder={verdict === "requestChanges" ? "What has to change" : "What you think of it"}
        value={review.body}
        onWrite={draft.write}
      />
      <OtherDraft names={[name]} />
      {review.comments.length > 0 && (
        <section aria-label="Comments on code">
          <h3 className="mb-1 text-muted-foreground">{Plural.count(review.comments.length, "comment")} on code</h3>
          <ul className="max-h-48 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border">
            {(placed === undefined ? review.comments : [...placed.placed, ...placed.gone]).map((one) => (
              <li key={one.key} className="flex min-w-0 items-start gap-2 py-1.5 ps-2.5 pe-1">
                <div className="min-w-0 flex-1">
                  <InlineButton
                    tone="muted"
                    className="max-w-full truncate"
                    onClick={() => {
                      wantedLines.want(LINES, one);
                      onDone();
                    }}
                  >
                    {commentedLabel({ ...one, path: PosixPath.name(one.path) })}
                  </InlineButton>
                  <p className="line-clamp-2 wrap-anywhere">{one.comment}</p>
                  {isGone(one) && (
                    <p className="text-warning-foreground">
                      {one._tag !== "Lines" ? "This file no longer has changes." : "These lines have changed."} It goes
                      into the text.
                    </p>
                  )}
                </div>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  className="max-md:size-10"
                  aria-label={`Remove the comment on ${commentedLabel(one)}`}
                  title="Remove"
                  onClick={() => {
                    draft.remove(one.key);
                  }}
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {offered.length > 1 && (
        <Radios<Verdict> label="Verdict" value={verdict} onChange={draft.choose} className="grid gap-0.5">
          {offered.map((one) => (
            <RadioRow
              key={one}
              id={one}
              className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-chosen max-md:min-h-12"
            >
              {one === verdict ? (
                <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-link" />
              ) : (
                <CircleIcon aria-hidden className="size-4 shrink-0 text-faint-foreground" />
              )}
              <span className="shrink-0 font-medium">{VERDICTS[one].label}</span>
              <span className="min-w-0 truncate text-muted-foreground">{VERDICTS[one].means}</span>
            </RadioRow>
          ))}
        </Radios>
      )}
      {isOwn && offered.length < there.verdicts.length && (
        <p className="text-muted-foreground">
          {forge?.name} doesn't let you approve your own {forge?.pull?.name ?? "pull request"}.
        </p>
      )}
      {send.error !== null && (
        <p role="alert" className="text-error-foreground">
          {isForgeProblem(send.error) && send.error.reason._tag === "Changed"
            ? "There are new commits, which you see now. Nothing was sent: look at them, and send it again."
            : send.error.message}
        </p>
      )}
      {refused.length > 0 && (
        <div role="alert" className="text-error-foreground">
          <p>The rest was sent, but not this:</p>
          {refused.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      <div className="flex justify-end">
        <Button size="xs" type="submit" className={OF_FINGERS} isBusy={send.isPending} disabled={!isSomething}>
          Send review
        </Button>
      </div>
    </form>
  );
}
