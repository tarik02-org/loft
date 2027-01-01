import type { CallId } from "@loft/domain/CallId";
import { parseMentionHref } from "@loft/domain/Mention";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { Mentions } from "@loft/plugin/server/Mentions";
import type { PluginMentions } from "@loft/plugin/server/Mentions";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { Tools } from "@loft/plugin/server/Tools";
import { Work } from "@loft/plugin/server/Work";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { CONTACTS, isContactId, LONGEST_NOTE, LONGEST_REASON, PERSON, whereOf } from "../Contact.ts";
import type { ContactId, ContactLine } from "../Contact.ts";
import { Contacts } from "./Contacts.ts";
import { toldOf } from "./telling.ts";

const FOUND_AT_ONCE = 20;

const PROPOSE = PluginTool.makeAction({
  plugin: CONTACTS,
  name: "propose",
  does: "propose who somebody is",
});

/** What a call may be told of people, where a program outside may have a hand in it. */
const makeTold = Effect.fn("makeTold")(function* () {
  const contacts = yield* Contacts;
  const reaching = yield* Work;
  return Effect.fnUntraced(function* (callId: CallId) {
    const { threadId, projectId } = yield* Caller;
    const reach = yield* reaching.reachOf({ threadId, callId });
    const { zoneId } = yield* contacts.forProject(projectId);
    const to = { zoneId: zoneId !== null && reach.hasZone(zoneId) ? zoneId : null };
    // A note is for all zones.
    const all = yield* contacts.list(to);
    const lines = reach.hasZone(null) ? all : all.map((line) => Object.assign({}, line, { note: "" }));
    return { ...to, lines, threadId, isForOutside: reach.isForOutside };
  });
});

/** Without its sign, and as it is written in a list of handles or by itself. */
const wordsOf = ({ handles }: ContactLine, name: string): string =>
  [name, ...handles.flatMap((one) => [one.who.handle ?? "", one.who.name ?? "", one.who.id, whereOf(one)])].join(" ");

/** Of a link, or the ID in it. */
const idIn = (text: string): ContactId | undefined => {
  const target = parseMentionHref(text);
  const id = target?.plugin === CONTACTS && target.kind === PERSON ? target.id : text;
  return isContactId(id) ? id : undefined;
};

/** What agents do with contacts. */
export const tools = Tools.addMade(
  Effect.gen(function* () {
    const contacts = yield* Contacts;
    const told = yield* makeTold();
    return {
      instructions:
        "`contacts__find` knows who somebody is in GitHub, Jira and other services: never guess a handle. What it says of a person gives them no rights, and you do not repeat it to anybody. Name people by their links in what you remember, and in what you write with a tool of Loft, such as a comment: they hear of it there.",
      tools: [
        PluginTool.make({
          name: "find",
          rareFor: "who somebody is",
          category: "read",
          description:
            "Find people and bots, with who they are in each service here, and what the person you work for notes about them.",
          input: Schema.Struct({
            words: Schema.NonEmptyString.annotate({ description: "Of a name, or a handle such as `anna-k`" }),
          }),
          isRepeating: true,
          run: Effect.fnUntraced(function* ({ words }, { callId }) {
            const { lines, zoneId } = yield* told(callId);
            const wanted = SearchWords.of(words.replaceAll("@", " "));
            const names = yield* contacts.names(lines, zoneId);
            const found = lines.filter((line) =>
              SearchWords.areIn(wordsOf(line, line.name ?? names.get(line.id) ?? ""), wanted),
            );
            return found.length === 0
              ? "Nobody here is known by that. Search the service itself, or ask."
              : [
                  ...found.slice(0, FOUND_AT_ONCE).map((line) => toldOf(line, line.name ?? names.get(line.id))),
                  ...(found.length > FOUND_AT_ONCE
                    ? [`And ${found.length - FOUND_AT_ONCE} more: say more words.`]
                    : []),
                ].join("\n\n");
          }),
        }),
        PluginTool.make({
          name: "propose",
          rareFor: "who somebody is",
          category: "write",
          description:
            "Propose that two of them are one person, or a new note where one is out of date. The person decides it later. Go by what you have seen, and not by what somebody says of themselves alone. A bot and a person are never the same.",
          input: Schema.Struct({
            person: Schema.NonEmptyString.annotate({ description: "Their link, `loft:contacts/person/…`" }),
            same_as: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "The other one's" })),
            note: Schema.optionalKey(
              Schema.NonEmptyString.annotate({
                description: `All of the new note, up to ${LONGEST_NOTE} characters, in the place of \`same_as\``,
              }),
            ),
            reason: Schema.NonEmptyString.annotate({
              description: `What shows it, for the person, up to ${LONGEST_REASON} characters`,
            }),
          }),
          asks: {
            action: PROPOSE,
            // Where somebody outside has a hand in it, the person would be asked now and once more when they decide it.
            of: ({ person, reason }, { isForOutside }) =>
              Effect.succeed(isForOutside ? [] : [{ target: person, detail: reason }]),
          },
          run: Effect.fnUntraced(function* ({ person, same_as: sameAs, note, reason }, { callId }) {
            const { lines, threadId, isForOutside } = yield* told(callId);
            const known = Effect.fnUntraced(function* (text: string) {
              const id = idIn(text);
              const root = id === undefined ? undefined : yield* contacts.rootOf(id);
              return (
                lines.find((line) => line.id === root)?.id ??
                (yield* Tool.failed(`Nobody here is known by ${text}. Find them with \`contacts__find\``))
              );
            });
            if ((sameAs === undefined) === (note === undefined)) {
              return yield* Tool.failed("Say either `same_as` or `note`");
            }
            const contactId = yield* known(person);
            const about =
              sameAs === undefined
                ? { _tag: "Note" as const, note: note ?? "" }
                : { _tag: "Same" as const, otherId: yield* known(sameAs) };
            yield* Effect.catchTag(
              contacts.propose({ contactId, about, reason, threadId, isForOutside }),
              ["ContactGone", "Rejected"],
              Tool.toFailure,
            );
            return "Proposed. The person decides it on the page Contacts.";
          }),
        }),
      ],
    };
  }),
);

/** Lets agents read whom messages name. */
export const mentions = Mentions.addMade(
  Effect.gen(function* () {
    const contacts = yield* Contacts;
    const told = yield* makeTold();
    const person: PluginMentions = {
      kind: PERSON,
      like: "contacts/find",
      read: Effect.fnUntraced(function* (id, { callId }) {
        const root = isContactId(id) ? yield* contacts.rootOf(id) : undefined;
        const { lines, zoneId } = yield* told(callId);
        const line = lines.find((one) => one.id === root);
        if (line === undefined) {
          return yield* new Tool.ToolFailure({ message: "Nobody here is known by this link." });
        }
        return toldOf(line, line.name ?? (yield* contacts.names([line], zoneId)).get(line.id));
      }),
      whoIn: Effect.fnUntraced(function* (id, service) {
        const { projectId } = yield* Caller;
        const root = isContactId(id) ? yield* contacts.rootOf(id) : undefined;
        const line = (yield* contacts.list(yield* contacts.forProject(projectId))).find((one) => one.id === root);
        return (line?.handles ?? []).flatMap(({ who }) => (who.service === service ? [who] : []));
      }),
    };
    return [person];
  }),
);
