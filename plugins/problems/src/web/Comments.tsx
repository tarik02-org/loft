import { useGoTo } from "@loft/plugin/client/GoTo";
import { useThread } from "@loft/plugin/client/known";
import { notDone } from "@loft/plugin/client/NotDone";
import { useStart } from "@loft/plugin/client/start";
import { Button, InlineButton } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { text } from "@loft/ui/fields";
import { Timestamp } from "@loft/ui/parts";
import { useLeave } from "@loft/ui/unsaved";
import { Textarea } from "@loft/ui/textarea";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { LONGEST_TEXT } from "../Problem.ts";
import type { Problem, ProblemComment, ProblemId } from "../Problem.ts";
import { useComment, useDeleteComment, useEditComment } from "../client/problems.ts";

interface CommentsProps {
  readonly problem: Problem;
  readonly onLeave: () => void;
}

type Doing = { readonly what: "add" } | { readonly what: "edit" | "delete"; readonly comment: ProblemComment };

export function Comments({ problem: { id: problemId, comments }, onLeave }: CommentsProps) {
  const remove = useDeleteComment();
  const [doing, setDoing] = useState<Doing>();
  const close = () => {
    setDoing(undefined);
  };

  return (
    <section aria-label="Comments" className="grid min-w-0 gap-2">
      <header className="flex items-center justify-between gap-2">
        <h3 className="font-medium">Comments</h3>
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => {
            setDoing({ what: "add" });
          }}
        >
          <PlusIcon /> Add comment
        </Button>
      </header>
      {comments.map((comment) => (
        <article key={comment.id} className="grid min-w-0 gap-1 rounded-lg bg-muted/60 px-3 py-2">
          <header className="flex min-w-0 items-center gap-2 text-xs">
            <Author comment={comment} onLeave={onLeave} />
            <Timestamp at={comment.createdAt} />
            {comment.updatedAt !== comment.createdAt && <span className="text-muted-foreground">Edited</span>}
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="Edit comment"
              title="Edit comment"
              onClick={() => {
                setDoing({ what: "edit", comment });
              }}
            >
              <PencilIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="Delete comment"
              title="Delete comment"
              onClick={() => {
                setDoing({ what: "delete", comment });
              }}
            >
              <Trash2Icon />
            </Button>
          </header>
          <p className="min-w-0 wrap-anywhere whitespace-pre-wrap">{comment.text}</p>
        </article>
      ))}
      <DialogPresence>
        {doing === undefined ? undefined : doing.what === "delete" ? (
          <ConfirmDialog
            title="Delete this comment?"
            description="This can't be undone."
            action="Delete"
            onConfirm={() => remove.run({ problemId, commentId: doing.comment.id })}
            onClose={close}
          />
        ) : (
          <WriteComment
            problemId={problemId}
            comment={doing.what === "add" ? undefined : doing.comment}
            onClose={close}
          />
        )}
      </DialogPresence>
    </section>
  );
}

interface AuthorProps {
  readonly comment: ProblemComment;
  readonly onLeave: () => void;
}

function Author({ comment: { byAgent, threadId }, onLeave }: AuthorProps) {
  const { thread } = useThread(threadId);
  const goTo = useGoTo();
  const start = useStart();
  const leave = useLeave();

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <span className="font-medium">{byAgent ? "Agent" : "You"}</span>
      {thread !== undefined && (
        <InlineButton
          tone="muted"
          className="min-w-0 shrink"
          onClick={() => {
            leave(() => {
              onLeave();
              start(goTo.thread(thread.id));
            });
          }}
        >
          <span className="truncate">{thread.title}</span>
        </InlineButton>
      )}
    </div>
  );
}

interface WriteCommentProps {
  readonly problemId: ProblemId;
  readonly comment: ProblemComment | undefined;
  readonly onClose: () => void;
}

function WriteComment({ problemId, comment, onClose }: WriteCommentProps) {
  const add = useComment();
  const edit = useEditComment();
  const [newId] = useState(() => crypto.randomUUID());

  return (
    <FormDialog
      title={comment === undefined ? "Add comment" : "Edit comment"}
      action={comment === undefined ? "Add" : "Save"}
      onClose={onClose}
      onSubmit={(form) => {
        const body = text(form, "comment");
        if (body === "") {
          return notDone("Write a comment");
        }
        return comment === undefined
          ? add.run({ problemId, newId, text: body })
          : edit.run({ problemId, commentId: comment.id, text: body });
      }}
    >
      <Textarea aria-label="Comment" name="comment" rows={4} defaultValue={comment?.text} maxLength={LONGEST_TEXT} />
    </FormDialog>
  );
}
