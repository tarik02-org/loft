import { useCommand } from "@loft/plugin/client/Command";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { OtherDraft } from "@loft/plugin/kit/OtherDraft";
import { Button } from "@loft/ui/button";
import { Note } from "@loft/ui/notes";
import { useRef } from "react";

import { SEND_COMMENT } from "../client/commands.ts";
import { useEditComment } from "../client/coding.ts";
import type { useRewriting } from "../client/rewriting.ts";
import type { Comment, ItemRef } from "../contract/Forge.ts";
import { MarkdownField } from "./MarkdownField.tsx";
import { OF_FINGERS } from "./presentation.tsx";
import { Prose } from "./Prose.tsx";

interface RewriteFormProps {
  readonly of: ItemRef;
  readonly comment: Comment;
  readonly rewriting: ReturnType<typeof useRewriting>;
}

/** A comment in the place where it is read, while its author writes it anew. */
export function RewriteForm({ of, comment, rewriting }: RewriteFormProps) {
  const { name, text = "", was, isContested, write, keepMine, done } = rewriting;
  const edit = useEditComment();
  const form = useRef<HTMLFormElement>(null);
  const cannot = isContested || text.trim() === "";
  const save = () => {
    if (cannot || edit.isPending) {
      return;
    }
    if (text === was) {
      done();
      return;
    }
    edit.mutate(
      { ref: of, comment: comment.id, body: text, was },
      {
        failed: SHOWN_HERE,
        onSuccess: () => {
          done(text);
        },
      },
    );
  };
  useCommand(SEND_COMMENT, save, { when: () => form.current?.contains(document.activeElement) === true });
  return (
    <form
      ref={form}
      aria-label="Edit the comment"
      className="space-y-2 py-1"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      {isContested && (
        <Note tone="warning" role="alert">
          <p>This comment was changed elsewhere since you began. It says now:</p>
          <div className="my-1.5 max-h-48 overflow-y-auto">
            <Prose of={`${comment.id} now`} text={comment.body} />
          </div>
          <span className="flex gap-1.5">
            <Button
              size="xs"
              variant="outline"
              className={OF_FINGERS}
              onClick={() => {
                edit.reset();
                keepMine();
              }}
            >
              Keep mine
            </Button>
            <Button
              size="xs"
              variant="outline"
              className={OF_FINGERS}
              onClick={() => {
                done();
              }}
            >
              Leave it so
            </Button>
          </span>
        </Note>
      )}
      <MarkdownField of={of} size="sm" autoFocus aria-label="Comment" value={text} onWrite={write} />
      <OtherDraft names={[name]} />
      {edit.error !== null && !isContested && (
        <p role="alert" className="text-xs text-error-foreground">
          {edit.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          size="xs"
          variant="ghost-muted"
          className={OF_FINGERS}
          onClick={() => {
            edit.reset();
            done();
          }}
        >
          Cancel
        </Button>
        <Button size="xs" type="submit" className={OF_FINGERS} isBusy={edit.isPending} disabled={cannot}>
          Save
        </Button>
      </div>
    </form>
  );
}
