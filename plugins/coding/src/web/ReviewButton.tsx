import { Button } from "@loft/ui/button";
import { later } from "@loft/ui/later";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { Sheet } from "@loft/ui/Sheet";
import * as Plural from "@loft/utils/Plural";
import { MessageSquareDiffIcon } from "lucide-react";
import { Suspense } from "react";

import { useReviewDraft } from "../client/reviewing.ts";
import { isOver } from "../contract/Forge.ts";
import type { Pull } from "../contract/Forge.ts";

// With what reads changes, which is large.
const ReviewPanel = later(() => import("./ReviewPanel.tsx").then((file) => file.ReviewPanel));

interface ReviewProps {
  readonly pull: Pull;
  readonly isOpen: boolean;
  readonly onOpenChange: (isOpen: boolean) => void;
}

/** Opens the review below it, and says how many comments wait in it. */
export function ReviewButton({ pull, isOpen, onOpenChange }: ReviewProps) {
  const { length } = useReviewDraft(pull.ref).review.comments;
  return (
    <Popover open={isOpen} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={<Button size="xs" variant="outline" className="shrink-0" />}
        aria-label={length === 0 ? "Review" : `Review, ${Plural.count(length, "comment")} not sent`}
      >
        <MessageSquareDiffIcon />
        Review
        {length > 0 && <span className="tabular-nums">{length}</span>}
      </PopoverTrigger>
      <PopoverPopup align="end" width="lg" aria-label="Review">
        <Suspense fallback={<div className="h-48" />}>
          <ReviewPanel
            pull={pull}
            onDone={() => {
              onOpenChange(false);
            }}
          />
        </Suspense>
      </PopoverPopup>
    </Popover>
  );
}

/** On a phone, while comments wait in it: how many. */
export function PendingReviewButton({ pull, onOpen }: { readonly pull: Pull; readonly onOpen: () => void }) {
  const { length } = useReviewDraft(pull.ref).review.comments;
  return (
    length > 0 &&
    !isOver(pull.state) && (
      <Button
        variant="outline"
        className="h-11 text-base tabular-nums"
        aria-label={`Review, ${Plural.count(length, "comment")} not sent`}
        onClick={onOpen}
      >
        <MessageSquareDiffIcon />
        {length}
      </Button>
    )
  );
}

/** The same on a phone, from below. */
export const ReviewSheet = ({ pull, isOpen, onOpenChange }: ReviewProps) => (
  <Sheet open={isOpen} label="Review" onOpenChange={onOpenChange}>
    <h2 className="px-5 pb-2 text-lg font-semibold">Review</h2>
    <div className="px-4">
      <Suspense fallback={<div className="h-48" />}>
        <ReviewPanel
          pull={pull}
          onDone={() => {
            onOpenChange(false);
          }}
        />
      </Suspense>
    </div>
  </Sheet>
);
