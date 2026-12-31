import { ConfirmDialog } from "@loft/ui/dialogs";
import { Button } from "@loft/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@loft/ui/menu";
import { EllipsisIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { useDeleteComment, useForgeOf } from "../client/coding.ts";
import { FEELINGS } from "../client/words.ts";
import { Feeling } from "../contract/Forge.ts";
import type { Comment, ItemRef } from "../contract/Forge.ts";
import { isSelf } from "../contract/rights.ts";
import { useReacting } from "./Reactions.tsx";

interface CommentMenuProps {
  readonly of: ItemRef;
  readonly comment: Comment;
  readonly onEdit: () => void;
}

/** What a person can do with a comment: say what they think of it, and change or delete one of their own. */
export function CommentMenu({ of, comment, onEdit }: CommentMenuProps) {
  const { forge, account } = useForgeOf(of);
  const remove = useDeleteComment();
  const { react } = useReacting(of, comment.id);
  const [isDeleting, setIsDeleting] = useState(false);
  const isOwn = isSelf(comment.author, account);
  const canReact = forge?.has?.includes("reactions") === true && comment.stays === undefined;
  const mayEdit = isOwn && comment.stays !== "asItIs";
  const mayDelete = isOwn && comment.stays === undefined;
  if (!canReact && !mayEdit) {
    return null;
  }
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              className="shrink-0 max-md:size-10"
              aria-label="More for the comment"
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          {canReact && (
            <div role="group" aria-label="React" className="grid grid-cols-8 max-md:grid-cols-4">
              {Feeling.literals.map((feeling) => (
                <MenuItem
                  key={feeling}
                  aria-label={FEELINGS[feeling].name}
                  className="justify-center px-1.5 text-base"
                  onClick={() => {
                    react(feeling);
                  }}
                >
                  {FEELINGS[feeling].sign}
                </MenuItem>
              ))}
            </div>
          )}
          {canReact && mayEdit && <MenuSeparator />}
          {mayEdit && (
            <MenuItem onClick={onEdit}>
              <PencilIcon />
              Edit
            </MenuItem>
          )}
          {mayDelete && (
            <MenuItem
              variant="destructive"
              onClick={() => {
                setIsDeleting(true);
              }}
            >
              <Trash2Icon />
              Delete…
            </MenuItem>
          )}
        </MenuPopup>
      </Menu>
      {isDeleting && (
        <ConfirmDialog
          title="Delete this comment?"
          description={`It is gone from ${forge?.name ?? "its host"} for everybody, and can't be brought back.`}
          action="Delete"
          onConfirm={() => remove.run({ ref: of, comment: comment.id })}
          onClose={() => {
            setIsDeleting(false);
          }}
        />
      )}
    </>
  );
}
