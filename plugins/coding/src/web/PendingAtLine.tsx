import { Button } from "@loft/ui/button";
import { Textarea } from "@loft/ui/textarea";
import { commentedLabel } from "@loft/domain/LineComment";
import { XIcon } from "lucide-react";

import { useReviewDraft } from "../client/reviewing.ts";
import type { Pending } from "../client/reviewing.ts";
import type { ItemRef } from "../contract/Forge.ts";

/** A comment that waits for the review to be sent, right under its lines, or the heading of its file. */
export function PendingAtLine({ of, one }: { readonly of: ItemRef; readonly one: Pending }) {
  const { say, remove } = useReviewDraft(of);
  const name = commentedLabel(one);
  return (
    <div className="px-3 py-2 text-xs">
      <div className="flex min-h-6 items-center justify-between gap-2 text-muted-foreground">
        In your review, not sent yet
        <Button
          size="icon-xs"
          variant="ghost-muted"
          className="max-md:size-10"
          aria-label={`Remove the comment on ${name}`}
          title="Remove"
          onClick={() => {
            remove(one.key);
          }}
        >
          <XIcon />
        </Button>
      </div>
      <Textarea
        size="sm"
        rows={1}
        aria-label={`In your review, ${name}`}
        value={one.comment}
        onChange={({ target }) => {
          say(one.key, target.value);
        }}
      />
    </div>
  );
}
