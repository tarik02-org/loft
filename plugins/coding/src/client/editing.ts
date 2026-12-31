import { changeDraft, useDraft, usePlaceStore } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";

import { isSameText } from "../contract/sameText.ts";
import type { AsSeen, Issue, ItemChange, Pull } from "../contract/Forge.ts";

const Texts = Schema.Struct({ title: Schema.String, body: Schema.String });
type Texts = typeof Texts.Type;
/** A title and a description that somebody rewrites, with what these were. */
export const Edit = Schema.Struct({ ...Texts.fields, was: Texts });
export type Edit = typeof Edit.Type;

const FIELDS = ["title", "body"] as const;
type Field = (typeof FIELDS)[number];

/**
 * The same once others have changed something meanwhile. What the person has left as it was becomes what it is now. What
 * both have changed is `contested`, and stays until the person says which one it is to be.
 */
export function followed(edit: Edit, now: Texts): { readonly edit: Edit; readonly contested: ReadonlyArray<Field> } {
  const isContested = (field: Field) =>
    !isSameText(now[field], edit.was[field]) &&
    !isSameText(edit[field], edit.was[field]) &&
    !isSameText(edit[field], now[field]);
  const contested = FIELDS.filter(isContested);
  const textOf = (field: Field) => (isSameText(edit[field], edit.was[field]) ? now[field] : edit[field]);
  const wasOf = (field: Field) => (contested.includes(field) ? edit.was[field] : now[field]);
  return {
    edit: { title: textOf("title"), body: textOf("body"), was: { title: wasOf("title"), body: wasOf("body") } },
    contested,
  };
}

/** What of it is another text now, with what it takes the place of. */
export function changeOf({ was, ...edit }: Edit): { readonly change: ItemChange; readonly was: AsSeen } | undefined {
  const title = edit.title.trim();
  const isTitle = title !== was.title;
  const isBody = !isSameText(edit.body, was.body);
  return isTitle || isBody
    ? {
        change: { ...(isTitle ? { title } : {}), ...(isBody ? { body: edit.body } : {}) },
        was: { ...(isTitle ? { title: was.title } : {}), ...(isBody ? { body: was.body } : {}) },
      }
    : undefined;
}

/** What a person makes of the title and the description, which is kept until they save it or give it up. */
export function useEditing({ ref, title, body }: Pick<Pull | Issue, "ref" | "title" | "body">) {
  const name = `edit ${JSON.stringify(ref)}`;
  const store = usePlaceStore();
  const [kept, keep] = useDraft(name, Edit);
  const now = { title, body };
  const change = (to: (edit: Edit) => Edit) => {
    changeDraft(store, name, Edit, (latest) => (latest === undefined ? undefined : to(followed(latest, now).edit)));
  };
  return {
    name,
    ...(kept === undefined ? { edit: undefined, contested: [] } : followed(kept, now)),
    begin: () => {
      if (kept === undefined) {
        keep({ ...now, was: now });
      }
    },
    write: (field: Field, to: (text: string) => string) => {
      change((edit) => ({ ...edit, [field]: to(edit[field]) }));
    },
    /** What others wrote takes the place of what the person has. */
    takeTheirs: () => {
      keep({ ...now, was: now });
    },
    /** What the person has is to take the place of what others wrote. */
    keepMine: () => {
      change((edit) => ({ ...edit, was: now }));
    },
    /** Lets go of it, unless there is more of it since. */
    done: (saved?: Edit) => {
      changeDraft(store, name, Edit, (latest) =>
        latest === undefined || saved === undefined || (latest.title === saved.title && latest.body === saved.body)
          ? undefined
          : latest,
      );
    },
    /** Brings back one that was given up. */
    restore: (edit: Edit) => {
      changeDraft(store, name, Edit, (latest) => latest ?? edit);
    },
  };
}
