import { ask } from "@loft/database/Store";
import { parseMentionHref } from "@loft/domain/Mention";
import { ThreadId } from "@loft/domain/Thread";
import { Caller } from "@loft/plugin/server/Caller";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { aboutName, FIELD_NAMES, fieldsOf, settledInWords } from "../client/ruleWords.ts";
import type { Names } from "../client/ruleWords.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { placeNamed, slugOf } from "../names.ts";
import { settle } from "../rules.ts";
import type { About, Fields, Rule, Says } from "../rules.ts";
import { Chats } from "./Chats.ts";
import { ChatStore } from "./ChatStore.ts";
import { threadAt } from "./store/ties.ts";

const USUAL = "usual";
/** What an agent can propose. What somebody may, and where the person is asked, is only said in the settings. */
export const Proposal = Schema.Struct({
  where: Schema.NonEmptyString.annotate({
    description:
      "A channel by the short name of your place there, or by its own name, `#team`. `you` for the chat that the person has with the bot alone, `everywhere` for what holds where nothing else is said",
  }),
  workspace: Schema.optionalKey(
    Schema.String.annotate({ description: "Which one, by its name, where several have such a channel" }),
  ),
  hears: Schema.optionalKey(
    Schema.Union([
      Schema.Literals(["mentions", "everything", "nothing", USUAL]),
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1440 })),
    ]).annotate({
      description:
        "What comes to an agent: only what names the bot, all of it at once, nothing, or all of it together every so many minutes",
    }),
  ),
  goesTo: Schema.optionalKey(
    Schema.Union([Schema.Literals(["newThread", "placeThread", "thisThread", USUAL]), Schema.NonEmptyString]).annotate({
      description:
        "To a new thread for each mention, to one of the place, to this conversation, or to another one, as `loft:thread/…`",
    }),
  ),
  writesFirst: Schema.optionalKey(
    Schema.Literals(["thisThread", "thisProject", "nobody"]).annotate({
      description:
        "Whose agent may write there without having been asked: yours, all of this project with its automations, or none",
    }),
  ),
  reportsTo: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description:
        "The project whose agents get what people report there, as `loft:project/…`, with the rights of that project; `nowhere` for none. Of a channel only",
    }),
  ),
});
export type Proposal = typeof Proposal.Type;

/** What becomes of a rule. */
interface Plan {
  readonly connection: ChatConnection;
  readonly rule: Rule;
  /** What people call what it is about, with its workspace. */
  readonly called: string;
  /** `Hears: Mentions → Nothing`, for each field that is another one then. */
  readonly changes: ReadonlyArray<string>;
}

const OWNER: About = { _tag: "Kind", kind: "owner" };
const EVERYWHERE: About = { _tag: "Everywhere" };
const isPlaceWord = (where: string, word: string) => where.trim().toLowerCase() === word;

const isOfPeople = ({ about }: Rule) => about._tag === "Person" || about._tag === "Kind";
/** What holds where a rule is about, for somebody whom a rule of their own is about, or for all others there. */
const settledFor = (
  rules: ReadonlyArray<Rule>,
  about: About,
  { groups }: Pick<ChatConnection, "groups">,
  who?: Rule["about"],
) => {
  const isOwnChat = about._tag === "Kind";
  const isOwner = isOwnChat || (who?._tag === "Kind" && who.kind === "owner");
  return settle(isOwnChat || who !== undefined ? rules : rules.filter((rule) => !isOfPeople(rule)), {
    person: {
      userId: who?._tag === "Person" ? who.userId : "",
      kind: who?._tag === "Kind" && who.kind !== "owner" ? who.kind : "member",
      isOwner,
    },
    place: {
      id: about._tag === "Place" ? about.place : "",
      isDirect: isOwnChat,
      isGroup: !isOwnChat && groups !== undefined,
    },
  });
};
/** What people can have by a rule of their own in a place, whatever that says. */
const isByPeople = (field: keyof Fields) => field === "hears" || field === "goesTo";

/** For what is about a workspace as a whole. */
const only = (all: ReadonlyArray<ChatConnection>) => {
  const [first, ...more] = all;
  return first === undefined || more.length > 0
    ? Tool.failed(`Say which one with \`workspace\`: ${all.map(({ name }) => name).join(", ")}.`)
    : Effect.succeed(first);
};

/** Works out which rule an agent wants to have changed, and what it says then. It changes nothing itself. */
export const makeProposing = Effect.fn("makeProposing")(function* () {
  const store = yield* ChatStore;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const { within, knownIn } = yield* Chats;

  /** The channel that is meant, among those of the zone. */
  const channelOf = Effect.fnUntraced(function* (
    { where, workspace }: Proposal,
    connections: ReadonlyArray<ChatConnection>,
  ) {
    const { threadId } = yield* Caller;
    const own = placeNamed(yield* ask(store.ties.ofThread(threadId)), where);
    const tied = own === undefined ? undefined : connections.find(({ id }) => id === own.connectionId);
    if (own !== undefined && tied !== undefined) {
      const alone = yield* tied
        .aloneWith(threadAt(own.place))
        .pipe(
          Effect.catchTag(
            "ChatError",
            () => new Tool.ToolFailure({ message: "The service does not say now what that place is." }),
          ),
        );
      const owner = yield* ask(store.owners.of(tied.id));
      if (alone !== null && alone !== owner?.userId) {
        return yield* Tool.failed(
          "That is somebody's own chat with the bot. There is no rule for it that you can propose.",
        );
      }
      return alone === null
        ? { connection: tied, about: { _tag: "Place", place: own.channel } as const, called: own.called }
        : { connection: tied, about: OWNER, called: "your own chat" };
    }
    const all = yield* Effect.forEach(connections, (connection) =>
      Effect.map(knownIn(connection.id), (known) => {
        // As an agent writes it, whatever letters people have in it.
        const found = known.find(({ about, name }) => about._tag === "Place" && slugOf(name) === slugOf(where));
        return found === undefined ? [] : [{ connection, about: found.about, called: `#${found.name}` }];
      }),
    );
    const [found, ...more] = all.flat();
    if (found === undefined) {
      return yield* Tool.failed(`There is no channel "${where}" that the bot is in, or that anybody has written in.`);
    }
    return more.length === 0 || workspace !== undefined
      ? found
      : yield* Tool.failed(
          `Several workspaces have "${where}": ${[found, ...more].map(({ connection: { name } }) => name).join(", ")}. Say which one with \`workspace\`.`,
        );
  });

  const connectionFor = Effect.fnUntraced(function* ({ workspace }: Proposal) {
    const { projectId } = yield* Caller;
    const all = (yield* within(projectId)).filter(({ name }) => workspace === undefined || name === workspace);
    return all.length === 0 ? yield* Tool.failed("There is no such workspace here.") : all;
  });
  const namesFor = Effect.fnUntraced(function* (all: ReadonlyArray<Says>) {
    const named = new Map((yield* projects.list).map(({ id, name }) => [id, name]));
    const titles = new Map<string, string>();
    for (const { goesTo, writesFirst } of all) {
      for (const one of [goesTo, writesFirst]) {
        if (typeof one === "object" && one?._tag === "Thread") {
          const thread = yield* Effect.option(threads.get(one.threadId));
          titles.set(one.threadId, thread._tag === "Some" ? thread.value.title : "gone");
        }
      }
    }
    return {
      levels: [],
      project: (id) => named.get(id) ?? "Deleted project",
      thread: (id) => titles.get(id) ?? "gone",
    } satisfies Names;
  });

  /** Nothing where it is to be none. */
  const projectOf = Effect.fnUntraced(function* ({ reportsTo }: Proposal, { zoneId }: ChatConnection) {
    if (reportsTo === undefined || isPlaceWord(reportsTo, "nowhere")) {
      return undefined;
    }
    const link = parseMentionHref(reportsTo.trim());
    const found = (yield* projects.list).find(({ id }) => id === link?.id);
    return link?.kind !== "project" || link.plugin !== undefined || found?.zoneId !== zoneId
      ? yield* Tool.failed(`${reportsTo} is no project that this chat can hand anything to.`)
      : found.id;
  });

  /** One that a person could choose too. */
  const threadNamed = Effect.fnUntraced(function* (link: string, { zoneId }: ChatConnection) {
    const target = parseMentionHref(link.trim());
    const refused = Tool.failed(
      `${link} is no thread that this chat can go to. Give the link of an open one, as \`loft:thread/…\`.`,
    );
    if (target?.kind !== "thread" || target.plugin !== undefined) {
      return yield* refused;
    }
    const { id, projectId, parent, closedAt } = yield* Effect.catchTag(
      threads.get(ThreadId.make(target.id)),
      "NotFound",
      () => refused,
    );
    const isHere = (yield* projects.list).some((one) => one.id === projectId && one.zoneId === zoneId);
    return isHere && parent === null && closedAt === null ? id : yield* refused;
  });
  const destinationOf = Effect.fnUntraced(function* (
    { goesTo }: Proposal,
    connection: ChatConnection,
  ): Effect.fn.Return<Fields["goesTo"] | undefined, Tool.ToolFailure, Caller> {
    switch (goesTo) {
      case undefined:
      case USUAL:
        return undefined;
      case "newThread":
      case "placeThread":
        return goesTo;
      case "thisThread":
        return { _tag: "Thread", threadId: (yield* Caller).threadId };
      default:
        return { _tag: "Thread", threadId: yield* threadNamed(goesTo, connection) };
    }
  });

  return Effect.fnUntraced(function* (wanted: Proposal): Effect.fn.Return<Plan, Tool.ToolFailure, Caller> {
    const { threadId, projectId } = yield* Caller;
    const connections = yield* connectionFor(wanted);
    const { connection, about, called } = isPlaceWord(wanted.where, "you")
      ? { connection: yield* only(connections), about: OWNER, called: "your own chat" }
      : isPlaceWord(wanted.where, "everywhere")
        ? { connection: yield* only(connections), about: EVERYWHERE, called: "all places" }
        : yield* channelOf(wanted, connections);
    const { hears, writesFirst } = wanted;
    const goesTo = yield* destinationOf(wanted, connection);
    const reportsTo = yield* projectOf(wanted, connection);
    const said: Says = {
      ...(hears === undefined || hears === USUAL
        ? {}
        : { hears: typeof hears === "number" ? { _tag: "Bundled", minutes: hears } : hears }),
      ...(goesTo === undefined ? {} : { goesTo }),
      ...(writesFirst === undefined || writesFirst === "nobody"
        ? {}
        : {
            writesFirst: writesFirst === "thisThread" ? { _tag: "Thread", threadId } : { _tag: "Project", projectId },
          }),
      ...(reportsTo === undefined ? {} : { reportsTo }),
    };
    const given = (["hears", "goesTo", "writesFirst", "reportsTo"] as const).filter(
      (field) => wanted[field] !== undefined,
    );
    const possible = new Set<keyof Fields>(fieldsOf(about, connection.groups !== undefined));
    const wrong = given.find((field) => !possible.has(field));
    if (given.length === 0 || wrong !== undefined) {
      return yield* Tool.failed(
        wrong === undefined
          ? "Say what is to change: `hears`, `goesTo`, `writesFirst` or `reportsTo`."
          : `\`${wrong}\` is nothing that can be said of ${called}.`,
      );
    }
    const rules = yield* ask(store.rules.of(connection.id));
    const before = rules.find((rule) => Equal.equals(rule.about, about))?.says ?? {};
    const kept = Object.fromEntries(Object.entries(before).filter(([field]) => given.every((one) => one !== field)));
    const rule: Rule = { about, says: { ...kept, ...said } };
    const now = settledFor(rules, about, connection);
    const after = [rule, ...rules.filter((one) => !Equal.equals(one.about, about))];
    const then = settledFor(after, about, connection);
    const names = yield* namesFor([before, rule.says, ...rules.map(({ says }) => says)]);
    const known = yield* knownIn(connection.id);
    const nameOf = (one: About) => known.find((found) => Equal.equals(found.about, one))?.name;
    /** Those for whom it is not so, as a rule of their own comes first: ` (Anna: Nothing)`. */
    const exceptFor = (field: keyof Fields) => {
      const others = about._tag === "Kind" || !isByPeople(field) ? [] : rules.filter(isOfPeople);
      const theirs = others.flatMap((one) => {
        const words = settledInWords(settledFor(after, about, connection, one.about), field, names);
        return one.says[field] === undefined || words === settledInWords(then, field, names)
          ? []
          : [`${aboutName(one.about, nameOf)}: ${words}`];
      });
      return theirs.length === 0 ? "" : ` (${theirs.join(", ")})`;
    };
    const changes = given.flatMap((field) => {
      const [old, fresh] = [settledInWords(now, field, names), settledInWords(then, field, names)];
      return old === fresh ? [] : [`${FIELD_NAMES[field]}: ${old} → ${fresh}${exceptFor(field)}`];
    });
    const except = given.flatMap((field) => {
      const theirs = exceptFor(field);
      return theirs === "" ? [] : [`${FIELD_NAMES[field]}${theirs}`];
    });
    return changes.length === 0
      ? yield* Tool.failed(
          `It is so already in ${called}${except.length === 0 ? "" : `, but not for those with a rule of their own. ${except.join("; ")}`}.`,
        )
      : { connection, rule, called: `${called} in ${connection.serviceName} (${connection.name})`, changes };
  });
});
