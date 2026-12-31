import { showToast } from "@loft/ui/toasts";
import type { FormDraft as OfForm } from "@loft/ui/dialogs";
import type { DraftOfThing } from "@loft/ui/Things";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { Fragment, useState } from "react";
import type { ReactNode } from "react";

import { removeDraft, useDraftOf, useDrafts, useDraftStore, useOtherOf } from "../client/drafts.ts";
import { useIsThere } from "../client/view.tsx";
import { OTHER_DRAFT, OtherDraftActions } from "./OtherDraft.tsx";

// A form for something new that is a draft from the first word on, until it is saved or removed. Its fields are kept by
// their names, but for passwords, and what is chosen beside them as the form says.

type Fields = Readonly<Record<string, string>>;

const Filled = Schema.Struct({
  fields: Schema.Record(Schema.String, Schema.String),
  chosen: Schema.optionalKey(Schema.Json),
  /** Which form has written it, so that one that is open notices what others write. */
  by: Schema.String,
});

/** What a form begins with, and what it says of itself. */
export interface KeptForm {
  readonly fields: Fields;
  readonly chosen: Schema.Json | undefined;
  readonly at: string | null;
  /**
   * For its `draft`. Those of its fields that are `words` make it one: with nothing in any of them it is none. `at` is
   * the project that it is for.
   */
  readonly of: (now: {
    readonly words: ReadonlyArray<string>;
    readonly chosen?: Schema.Json;
    readonly at?: string | null;
  }) => OfForm;
  /** Once it is saved. */
  readonly done: () => void;
}

/** What a form is to remember while it is open. */
const makeCourse = () => {
  let first: unknown;
  let isOver = false;
  return {
    /** Whether it is as it was before anybody did something, which is no draft yet. */
    isUntouched: (content: typeof Filled.Type): boolean => {
      first ??= content;
      return Equal.equals(first, content);
    },
    /** It was saved or removed. The form is still there while it goes away. */
    end: () => {
      isOver = true;
    },
    isOver: () => isOver,
  };
};

interface FormDraftProps {
  readonly kind: string;
  /** Without one, it is of something that there is, which keeps no draft. */
  readonly id: string | undefined;
  readonly children: (kept: KeptForm | undefined) => ReactNode;
}

/** Gives a form its draft. */
export const FormDraft = ({ kind, id, children }: FormDraftProps) =>
  id === undefined ? (
    children(undefined)
  ) : (
    <Kept key={id} kind={kind} id={id}>
      {children}
    </Kept>
  );

function Kept({ kind, id, children }: FormDraftProps & { readonly id: string }) {
  const store = useDraftStore();
  const [draft, change] = useDraftOf(kind, id, Filled);
  const other = useOtherOf(kind, id);
  const isOtherThere = useIsThere(other);
  const [me] = useState(() => crypto.randomUUID());
  /** What the fields began with. What is typed since is in the page. */
  const [begun, setBegun] = useState({ body: draft, round: 0 });
  if (draft !== undefined && draft.content.by !== me && !Equal.equals(draft.content, begun.body?.content)) {
    // It goes on elsewhere, or the person has taken the other one.
    setBegun({ body: draft, round: begun.round + 1 });
  }
  const [course] = useState(makeCourse);
  const remove = () => {
    course.end();
    showToast({ says: "Draft removed", action: { name: "Undo", onAct: removeDraft(store, { kind, id }) } });
  };
  return (
    <Fragment key={begun.round}>
      {children({
        fields: begun.body?.content.fields ?? {},
        chosen: begun.body?.content.chosen,
        at: begun.body?.at ?? null,
        of: ({ words, chosen, at = null }) => ({
          onFilled: (fields) => {
            const content = { fields, ...(chosen === undefined ? {} : { chosen }), by: me };
            const isSame =
              draft === undefined
                ? course.isUntouched(content)
                : draft.at === at && Equal.equals({ ...draft.content, by: me }, content);
            if (isSame || course.isOver()) {
              return;
            }
            const hasWords = words.some((name) => (fields[name] ?? "").trim() !== "");
            change((latest) => (hasWords ? { at, since: latest?.since ?? Date.now(), content } : undefined));
          },
          onDiscard: draft === undefined ? undefined : remove,
          notice: isOtherThere && (
            <div role="status" className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              <span className="me-1">{OTHER_DRAFT}</span>
              <OtherDraftActions {...other} />
            </div>
          ),
        }),
        done: () => {
          course.end();
          change(() => undefined);
        },
      })}
    </Fragment>
  );
}

/** Those of a kind, for the list of what they become. */
export function useFormDrafts(
  kind: string,
  describe: (fields: Fields) => Pick<DraftOfThing, "title" | "detail">,
  isHere: (at: string | null) => boolean = () => true,
): ReadonlyArray<DraftOfThing> {
  const store = useDraftStore();
  return useDrafts(kind, Filled)
    .filter(({ at }) => isHere(at))
    .map(({ id, content }) => {
      const { title, detail } = describe(content.fields);
      const onRemove = () => {
        showToast({ says: "Draft removed", action: { name: "Undo", onAct: removeDraft(store, { kind, id }) } });
      };
      return { id, title, detail, onRemove };
    });
}
