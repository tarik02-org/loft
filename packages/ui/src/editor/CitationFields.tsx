import { Button } from "#/base/button.tsx";
import type { CommentFieldHandle, CommentFieldProps } from "#/editor/commentField.tsx";
import { XIcon } from "lucide-react";
import { useEffect, useImperativeHandle, useRef } from "react";
import type { ReactNode, Ref } from "react";

export interface CitationFieldsHandle {
  /** Goes from the text into the first comment; answers whether there is one. */
  readonly enter: () => boolean;
  readonly focusedKey: () => string | undefined;
  readonly resume: (key: string) => boolean;
}

/** Something that the message quotes, with what the person says of it. */
export interface CitationField {
  readonly key: string;
  /** For who does not see it. */
  readonly label: string;
  readonly comment: string;
  /** Draws it around the field for the comment. */
  readonly draw: (field: ReactNode) => ReactNode;
}

type Side = "start" | "end";
interface CitationFieldsProps {
  readonly ref: Ref<CitationFieldsHandle>;
  readonly citations: ReadonlyArray<CitationField>;
  /** The key of the one that has just come, of which the person may say something at once. */
  readonly fresh: string | undefined;
  readonly onComment: (key: string, comment: string) => void;
  readonly onRemove: (key: string) => void;
  /** Goes back to the end of the text. */
  readonly onLeave: () => void;
  /** Draws the field for a comment. */
  readonly children: (field: CommentFieldProps) => ReactNode;
}

const Placed = ({ draw, ...field }: CommentFieldProps & { readonly draw: (field: CommentFieldProps) => ReactNode }) =>
  draw(field);

/** What a message cites, below its text, each with what the person says of it. */
export function CitationFields({ ref, citations, fresh, onComment, onRemove, onLeave, children }: CitationFieldsProps) {
  const fields = useRef(new Map<string, CommentFieldHandle>());
  /** The comment at a place, with the caret on the side that one comes from; above the first is the text. */
  const goTo = (index: number, side: Side): boolean => {
    const field = fields.current.get(citations[index]?.key ?? "");
    if (field !== undefined) {
      field.focus(side);
    } else if (index < 0) {
      onLeave();
    }
    return field !== undefined || index < 0;
  };
  useImperativeHandle(ref, () => ({
    enter: () => goTo(0, "start"),
    focusedKey: () => [...fields.current].find(([, field]) => field.element() === document.activeElement)?.[0],
    resume: (key) => {
      const field = fields.current.get(key);
      field?.focus();
      return field !== undefined;
    },
  }));
  const lastFresh = useRef<string>(undefined);
  const freshThere = citations.some(({ key }) => key === fresh) ? fresh : undefined;
  useEffect(() => {
    if (freshThere !== undefined && freshThere !== lastFresh.current) {
      fields.current.get(freshThere)?.focus("end");
    }
    lastFresh.current = freshThere;
  }, [freshThere]);

  return citations.length === 0 ? null : (
    <ul
      aria-label="Citations"
      className="mt-2 grid max-h-[min(14rem,30cqh)] gap-3 overflow-y-auto overscroll-y-contain"
    >
      {citations.map(({ key, label, comment, draw }, index) => (
        <li key={key} className="relative min-w-0 pe-9">
          {draw(
            <Placed
              ref={(field) => {
                if (field !== null) {
                  fields.current.set(key, field);
                }
                return () => {
                  fields.current.delete(key);
                };
              }}
              label={`Comment on: ${label}`}
              value={comment}
              onChange={(said) => {
                onComment(key, said);
              }}
              onAbove={() => goTo(index - 1, "end")}
              onBelow={() => goTo(index + 1, "start")}
              onLeave={onLeave}
              onEmptied={() => {
                goTo(index - 1, "end");
                onRemove(key);
              }}
              draw={children}
            />,
          )}
          <Button
            size="icon-xs"
            variant="ghost-muted"
            // Far enough in that what a finger can hit does not make the list scroll sideways.
            className="absolute end-2 top-0"
            aria-label={`Remove the citation: ${label}`}
            title="Remove"
            // The caret stays where the person writes.
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onClick={({ currentTarget }) => {
              // Unless it is in what goes: the button itself, or the comment.
              const focused = document.activeElement;
              if (focused === currentTarget || focused === fields.current.get(key)?.element()) {
                goTo(index + 1 < citations.length ? index + 1 : index - 1, "end");
              }
              onRemove(key);
            }}
          >
            <XIcon />
          </Button>
        </li>
      ))}
    </ul>
  );
}
