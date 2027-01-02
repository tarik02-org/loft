import { LevelId } from "@loft/domain/LevelId";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Schema from "effect/Schema";

import { PersonKind } from "./contract/Chat.ts";

/** What a rule can say. */
export const Fields = Schema.Struct({
  /**
   * Whom an agent listens to in a group into which others can bring the bot. Of a place only, and only where the service
   * has such groups: until it is said there, nothing of the group is heard.
   */
  listensTo: Schema.Literals(["me", "everybody"]),
  /** What of a place reaches an agent at all. A reply where a thread of Loft is tied already always does. */
  hears: Schema.Union([
    Schema.Literals(["mentions", "everything", "nothing"]),
    /**
     * What is said in a channel, together every so many minutes, as words that nobody has said to the agent. A mention
     * comes at once all the same.
     */
    Schema.TaggedStruct("Bundled", { minutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1440 })) }),
  ]),
  /** Where a message goes that belongs to no thread yet. */
  goesTo: Schema.Union([
    Schema.Literals([
      "newThread",
      /** One for the whole place. */
      "placeThread",
      /** One for the whole workspace, for the owner alone: anybody else has one for the place. */
      "inbox",
    ]),
    /** One that the person has chosen, which may have several places: its agent knows what is said in all of them. */
    Schema.TaggedStruct("Thread", { threadId: ThreadId }),
  ]),
  /** Where new threads are; `null` is a project that Loft makes for the workspace. */
  project: Schema.NullOr(ProjectId),
  /** How far an agent goes for whoever writes. */
  may: Schema.Union([Schema.Literals(["nothing", "asOwner"]), LevelId]),
  /** Where the owner is asked for leave. */
  approvals: Schema.Literals(["direct", "there", "loft"]),
  /** Whether the owner can say "Always" from outside of Loft. */
  always: Schema.Literals(["loft", "alsoThere"]),
  /**
   * Whose agents may write there without anybody having asked: of a channel, and of the owner for their own chat with the
   * bot. Those of a project, with what is inside it, or that of one thread.
   */
  writesFirst: Schema.NullOr(
    Schema.Union([
      Schema.TaggedStruct("Project", { projectId: ProjectId }),
      Schema.TaggedStruct("Thread", { threadId: ThreadId }),
    ]),
  ),
  /**
   * Which project gets what people report there: its agents work with the rights of the project then, and not by how far
   * the agent goes for whoever has written. Of a place only.
   */
  reportsTo: Schema.NullOr(ProjectId),
});
export type Fields = typeof Fields.Type;

/** Whom or what a rule is about. */
export const About = Schema.Union([
  Schema.TaggedStruct("Everywhere", {}),
  /** Chats with one person alone. */
  Schema.TaggedStruct("Direct", {}),
  Schema.TaggedStruct("Place", { place: Schema.String }),
  Schema.TaggedStruct("Kind", { kind: Schema.Literals(["owner", ...PersonKind.literals]) }),
  Schema.TaggedStruct("Person", { userId: Schema.String }),
]);
export type About = typeof About.Type;

export const keyOf = (about: About): string =>
  about._tag === "Kind"
    ? about.kind
    : about._tag === "Place"
      ? `place ${about.place}`
      : about._tag === "Person"
        ? `person ${about.userId}`
        : about._tag;

/** What differs there from what holds without it. */
export const Says = Schema.Struct({
  listensTo: Schema.optionalKey(Fields.fields.listensTo),
  hears: Schema.optionalKey(Fields.fields.hears),
  goesTo: Schema.optionalKey(Fields.fields.goesTo),
  project: Schema.optionalKey(Fields.fields.project),
  may: Schema.optionalKey(Fields.fields.may),
  approvals: Schema.optionalKey(Fields.fields.approvals),
  always: Schema.optionalKey(Fields.fields.always),
  writesFirst: Schema.optionalKey(Fields.fields.writesFirst),
  reportsTo: Schema.optionalKey(Fields.fields.reportsTo),
});
export type Says = typeof Says.Type;
/** It says only what differs. */
export const Rule = Schema.Struct({ about: About, says: Says });
export type Rule = typeof Rule.Type;

/** What a person can choose, and has at first. */
export const BUNDLE_MINUTES = [5, 10, 30, 60, 240] as const;
export const USUAL_BUNDLE = 10;

export const EVERYWHERE: Fields = {
  listensTo: "everybody",
  hears: "mentions",
  goesTo: "newThread",
  project: null,
  may: "colleague",
  approvals: "direct",
  always: "loft",
  writesFirst: null,
  reportsTo: null,
};

/** The same for a service where others bring the bot into groups: each is one conversation. */
export const EVERYWHERE_IN_GROUPS: Fields = { ...EVERYWHERE, goesTo: "placeThread" };

/** What holds until a person says something else. */
export const USUAL: ReadonlyArray<Rule> = [
  { about: { _tag: "Direct" }, says: { hears: "everything", goesTo: "inbox" } },
  { about: { _tag: "Kind", kind: "owner" }, says: { may: "asOwner" } },
  { about: { _tag: "Kind", kind: "guest" }, says: { may: "nothing" } },
  { about: { _tag: "Kind", kind: "stranger" }, says: { may: "nothing" } },
  { about: { _tag: "Kind", kind: "bot" }, says: { hears: "nothing", may: "nothing" } },
];

export interface Writing {
  readonly person: { readonly userId: string; readonly kind: PersonKind; readonly isOwner: boolean };
  readonly place: {
    readonly id: string;
    readonly isDirect: boolean;
    /** Whether people there see one conversation, and no threads below messages. */
    readonly isGroup?: boolean;
  };
}

/** What holds, and which rule says so. */
export type Settled = {
  readonly [Field in keyof Fields]: { readonly value: Fields[Field]; readonly from: About };
} & {
  /** With the level of the place, where a person has another one: the less of both holds, row by row. */
  readonly may: { readonly and?: LevelId };
};

/** Nobody else is ever taken for the owner, whatever a rule says. */
const asOthers = (may: Fields["may"]) => (may === "asOwner" ? "colleague" : may);
/** All that hold for somebody else. */
export const levelsOf = ({
  may: { value, and },
}: Pick<Settled, "may">): readonly [LevelId, ...ReadonlyArray<LevelId>] => {
  const may = asOthers(value);
  return [may === "nothing" ? "read" : may, ...(and === undefined ? [] : [and])];
};

/**
 * What holds for somebody in a place. The person is asked first, then the place, then everywhere; but where all of a place
 * goes to one thread, that holds for whoever writes there. Of what they may, the narrower of the two holds, so that no
 * place opens more to somebody than they have, nor they more in a place. Only the owner of Loft has the same everywhere,
 * and nobody else is ever taken for them, whatever a rule says.
 */
export function settle(rules: ReadonlyArray<Rule>, { person, place }: Writing): Settled {
  const all = [...rules, ...USUAL];
  const usual = place.isGroup === true ? EVERYWHERE_IN_GROUPS : EVERYWHERE;
  const said = <Field extends keyof Fields>(field: Field, isMeant: (about: About) => boolean) => {
    for (const { about, says } of all) {
      const value = says[field];
      if (value !== undefined && isMeant(about)) {
        return { value, from: about };
      }
    }
    return undefined;
  };
  const listensTo = said("listensTo", (about) => about._tag === "Place" && about.place === place.id);
  // Nobody belongs to such a service more than others, so whom the person listens to is as good as a member there.
  const kind = person.kind === "stranger" && listensTo?.value === "everybody" ? "member" : person.kind;
  const byPerson = <Field extends keyof Fields>(field: Field) =>
    said(field, (about) => about._tag === "Person" && about.userId === person.userId) ??
    (person.isOwner ? said(field, (about) => about._tag === "Kind" && about.kind === "owner") : undefined) ??
    said(field, (about) => about._tag === "Kind" && about.kind === kind);
  const byPlace = <Field extends keyof Fields>(field: Field) =>
    said(field, (about) => about._tag === "Place" && about.place === place.id) ??
    (place.isDirect ? said(field, ({ _tag }) => _tag === "Direct") : undefined);
  const everywhere = <Field extends keyof Fields>(field: Field) =>
    said(field, ({ _tag }) => _tag === "Everywhere") ?? {
      value: usual[field],
      from: { _tag: "Everywhere" as const },
    };
  const first = <Field extends keyof Fields>(field: Field) => byPerson(field) ?? byPlace(field) ?? everywhere(field);

  const mostOf = (): Settled["may"] => {
    const own = byPerson("may");
    if (person.isOwner) {
      return own ?? everywhere("may");
    }
    if (listensTo?.value === "me") {
      return { value: "nothing", from: listensTo.from };
    }
    const [one, other] = [own, byPlace("may")];
    if (one === undefined || other === undefined || one.value === "nothing" || other.value === "nothing") {
      const only = one?.value === "nothing" ? one : (other ?? one ?? everywhere("may"));
      return { ...only, value: asOthers(only.value) };
    }
    const [value, and] = [asOthers(one.value), asOthers(other.value)];
    return { value, from: one.from, ...(and === value || and === "nothing" ? {} : { and }) };
  };
  /**
   * The one thread of the workspace is the owner's own, with all that they have said there. And what somebody says to the
   * bot alone comes into a thread with others only if a rule about them says so.
   */
  const goesTo = (): Settled["goesTo"] => {
    const here = byPlace("goesTo") ?? everywhere("goesTo");
    // One conversation is not split by who writes in it.
    const isOne = !place.isDirect && (here.value === "placeThread" || typeof here.value === "object");
    const at = isOne ? here : first("goesTo");
    const isKept =
      at.value === "inbox" || (typeof at.value === "object" && place.isDirect && at.from._tag !== "Person");
    return isKept && !person.isOwner ? { ...at, value: "placeThread" } : at;
  };
  return {
    listensTo: listensTo ?? everywhere("listensTo"),
    hears: first("hears"),
    goesTo: goesTo(),
    project: first("project"),
    may: mostOf(),
    approvals: first("approvals"),
    always: first("always"),
    writesFirst: first("writesFirst"),
    reportsTo: byPlace("reportsTo") ?? everywhere("reportsTo"),
  };
}
