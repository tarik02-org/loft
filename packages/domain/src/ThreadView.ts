import * as Schema from "effect/Schema";

import type { Answers } from "./Theme.ts";

// What of an agent's work a thread shows, and what of that is open without being pressed: `docs/internals/interface.md`.

/** What an agent does, as a person tells it apart. */
export const GROUPS = [
  "thinking",
  "words",
  "commands",
  "reads",
  "edits",
  "pictures",
  "agents",
  "messages",
  "outside",
  "other",
] as const;
export type Group = (typeof GROUPS)[number];

/** What a call is for, as its tool says it, each with the group that it is of. */
export const KINDS = {
  command: "commands",
  git: "commands",
  test: "commands",
  script: "commands",
  host: "commands",
  file: "reads",
  knowledge: "reads",
  online: "reads",
  edit: "edits",
  picture: "pictures",
  page: "pictures",
  craft: "pictures",
  subagent: "agents",
  thread: "agents",
  agentMessage: "messages",
  chat: "messages",
  comment: "messages",
  push: "outside",
  pull: "outside",
  service: "outside",
  loft: "other",
  wait: "other",
  server: "other",
} as const satisfies Readonly<Record<string, Group>>;
export type CallKind = keyof typeof KINDS;

/** Those that a person can have in sight, or folded, whatever becomes of their group. The two others are what is left of theirs. */
export type Apart = Exclude<CallKind, "command" | "edit">;
export const isApart = (kind: CallKind): kind is Apart => kind !== "command" && kind !== "edit";
// SAFETY: it has these keys.
export const APART = (Object.keys(KINDS) as ReadonlyArray<CallKind>).filter(isApart);

/** Those of which a step has something in it that is worth seeing without a press. */
export const WITH_CONTENT = [
  "thinking",
  "words",
  "commands",
  "edits",
  "pictures",
  "agents",
  "messages",
] as const satisfies ReadonlyArray<Group>;
export type WithContent = (typeof WITH_CONTENT)[number];

/** When what a step has in it is there without a press. `always` keeps the step in sight, also once its turn is folded. */
export const Content = Schema.Literals(["never", "active", "turn", "always"]);
export type Content = typeof Content.Type;

const Sight = Schema.Literals(["group", "shown", "folded"]);
const WorkLine = Schema.Literals(["above", "below", "hidden"]);

const named = <const Kind extends string, const Name extends string, const Value>(
  kind: Kind,
  names: ReadonlyArray<Name>,
  value: Value,
) =>
  // SAFETY: each of the names has its key, and there are no others.
  Object.fromEntries(names.map((name) => [`${kind}.${name}`, value])) as {
    readonly [Key in `${Kind}.${Name}`]: Value;
  };

const VALUES = {
  /** What is in sight. The rest is behind the line of its turn. */
  ...named("shows", GROUPS, Schema.Boolean),
  ...named("content", WITH_CONTENT, Content),
  /** Whether a kind goes with its group. */
  ...named("only", APART, Sight),
  /** Whether steps that follow each other are one line. */
  isTogether: Schema.Boolean,
  /** Whether the work of a turn folds once that is over. */
  folds: Schema.Boolean,
  /** Whether the files that a turn has edited are listed under its answer. */
  hasFiles: Schema.Boolean,
  hasPrice: Schema.Boolean,
  /** Whether it is seen what woke an agent that had nothing to tell of it. */
  hasEvents: Schema.Boolean,
  /** Where the line stands that says how long a turn took, and unfolds its work. */
  line: WorkLine,
};
/** All of it, as it counts in one place. */
export type ThreadView = { readonly [Key in keyof typeof VALUES]: (typeof VALUES)[Key]["Type"] };
export type ViewKey = keyof ThreadView;
// SAFETY: it is made of these keys.
export const VIEW_KEYS = Object.keys(VALUES) as ReadonlyArray<ViewKey>;

/** What rows of a thread are made by. */
export interface ThreadLook {
  readonly view: ThreadView;
  readonly answers: Answers;
  /** By its first position a turn that is over, and is shown as while it went on: to see what is only there then. */
  readonly now?: { readonly turn: number; readonly step: string | undefined } | undefined;
}

export const NORMAL: ThreadView = {
  ...named("shows", GROUPS, true),
  ...named("content", WITH_CONTENT, "never"),
  "content.words": "turn",
  "content.pictures": "turn",
  ...named("only", APART, "group"),
  // Others see what came of these.
  "only.pull": "shown",
  "only.chat": "shown",
  "only.comment": "shown",
  isTogether: true,
  folds: true,
  hasFiles: true,
  hasPrice: true,
  hasEvents: true,
  // How long it took stands under the answer then.
  line: "hidden",
};
const CALM: ThreadView = {
  ...NORMAL,
  ...named("shows", GROUPS, false),
  "content.pictures": "never",
  ...named("only", APART, "group"),
  hasEvents: false,
};
const FULL: ThreadView = {
  ...NORMAL,
  ...named("content", WITH_CONTENT, "turn"),
  "content.edits": "always",
  "content.pictures": "always",
  isTogether: false,
  folds: false,
  line: "above",
};
/** How threads are when nobody has said anything. */
export const USUAL_LOOK: ThreadLook = { view: NORMAL, answers: "written" };
/** Views to begin with. */
export const LOOKS = { calm: CALM, normal: NORMAL, full: FULL };
export type Look = keyof typeof LOOKS;

const optional = <Fields extends Readonly<Record<string, Schema.Constraint>>>(fields: Fields) =>
  // SAFETY: each field stays by its name.
  Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, Schema.optionalKey(field)])) as {
    readonly [Name in keyof Fields]: Schema.optionalKey<Fields[Name]>;
  };

const Said = Schema.Struct({
  /** What all else has here that nothing else is said of. */
  look: Schema.optionalKey(Schema.Literals(["calm", "normal", "full"])),
  ...optional(VALUES),
});
/** What a person has said of it. */
export type SaidView = Partial<ThreadView> & { readonly look?: Look };
/** Its type has a name, or all that has settings in it would spell each value out. */
export const SaidView: Schema.Codec<SaidView> = Said;

export const viewOf = ({ look = "normal", ...own }: SaidView): ThreadView => ({ ...LOOKS[look], ...own });

/** The look that all of it is, exactly. */
export const lookOf = (view: ThreadView): Look | undefined =>
  // SAFETY: the keys are those of the looks.
  (Object.keys(LOOKS) as ReadonlyArray<Look>).find((look) => VIEW_KEYS.every((key) => view[key] === LOOKS[look][key]));

/** What is said once all of it is as in a look. */
export const sayingLook = (look: Look): SaidView => (look === "normal" ? {} : { look });

/** What is said once there is another value. What would be there anyway is not said. */
export function withValue<Key extends ViewKey>(said: SaidView, key: Key, value: ThreadView[Key]): SaidView {
  const others: SaidView = Object.fromEntries(Object.entries(said).filter(([name]) => name !== key));
  return viewOf(others)[key] === value ? others : { ...others, [key]: value };
}
