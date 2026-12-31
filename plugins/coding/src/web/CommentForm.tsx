import { useCommand } from "@loft/plugin/client/Command";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { changeDraft, useDraft, usePlaceStore } from "@loft/plugin/client/view";
import { OtherDraft } from "@loft/plugin/kit/OtherDraft";
import { Button } from "@loft/ui/button";
import * as Schema from "effect/Schema";
import { SendIcon } from "lucide-react";
import { useRef } from "react";

import { SEND_COMMENT } from "../client/commands.ts";
import { useSay } from "../client/coding.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { MarkdownField } from "./MarkdownField.tsx";
import { OF_FINGERS } from "./presentation.tsx";

interface CommentFormProps {
  readonly of: ItemRef;
  readonly discussion?: string;
  readonly placeholder: string;
  readonly isFresh?: boolean;
  readonly onDone?: () => void;
}

/** What a person writes, about all of it or in a thread. It is kept until it is sent. */
export function CommentForm({ of, discussion, placeholder, isFresh = false, onDone }: CommentFormProps) {
  const say = useSay();
  const name = `comment ${JSON.stringify(of)} ${discussion ?? ""}`;
  const store = usePlaceStore();
  const [draft] = useDraft(name, Schema.String);
  const body = draft ?? "";
  const send = () => {
    if (body.trim() !== "" && !say.isPending) {
      say.mutate(
        { ref: of, body: body.trim(), ...(discussion === undefined ? {} : { discussion }) },
        {
          failed: SHOWN_HERE,
          onSuccess: () => {
            // What was written since is another comment.
            changeDraft(store, name, Schema.String, (now) => {
              if (now !== draft) {
                return now;
              }
              onDone?.();
              return undefined;
            });
          },
        },
      );
    }
  };
  const form = useRef<HTMLFormElement>(null);
  useCommand(SEND_COMMENT, send, { when: () => form.current?.contains(document.activeElement) === true });
  return (
    <form
      ref={form}
      className="space-y-2 text-xs"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <MarkdownField
        of={of}
        size="sm"
        autoFocus={isFresh}
        aria-label={placeholder}
        placeholder={placeholder}
        value={body}
        onWrite={(to) => {
          changeDraft(store, name, Schema.String, (now = "") => to(now) || undefined);
        }}
      />
      {/* It may come while somebody writes. */}
      <OtherDraft names={[name]} />
      {say.error !== null && <p className="text-xs text-error-foreground">{say.error.message}</p>}
      <div className="flex justify-end gap-2">
        {onDone !== undefined && (
          <Button size="xs" variant="ghost-muted" className={OF_FINGERS} onClick={onDone}>
            Cancel
          </Button>
        )}
        <Button size="xs" type="submit" className={OF_FINGERS} disabled={body.trim() === "" || say.isPending}>
          <SendIcon />
          {say.isPending ? "Sending…" : discussion === undefined ? "Comment" : "Reply"}
        </Button>
      </div>
    </form>
  );
}
