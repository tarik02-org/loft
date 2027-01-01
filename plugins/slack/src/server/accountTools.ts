import { strangersData } from "@loft/domain/setOff";
import { throughOutages } from "@loft/database/statements";
import { ask } from "@loft/database/Store";
import { LONGEST_LETTER } from "@loft/domain/Request";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { Mentions } from "@loft/plugin/server/Mentions";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { Tools } from "@loft/plugin/server/Tools";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Iso from "@loft/utils/Iso";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import type { Account, NamedChannel } from "../Account.ts";
import { addressOfMessage, MESSAGE, messageAt, messageOfId } from "../messageAddress.ts";
import type { MessageAddress } from "../messageAddress.ts";
import { SlackProblem } from "../Workspace.ts";
import { Accounts } from "./Accounts.ts";
import { SentStore } from "./SentStore.ts";
import type { AsPerson, SlackPlace } from "./asPerson.ts";

/** The most characters of one message: some apps post whole logs. */
const LONGEST = 8000;
/** Of places in one answer. */
const PLACES = 50;

const As = {
  account: Schema.optionalKey(
    Schema.String.annotate({ description: "Which workspace, where there are several: its name in Loft" }),
  ),
};
const Next = {
  next: Schema.optionalKey(
    Schema.String.annotate({ description: "`next` of the answer before, for what comes after" }),
  ),
};
const More = { next: Schema.optionalKey(Schema.String.annotate({ description: "There is more" })) };

const Message = Schema.Struct({
  by: Schema.String,
  isPerson: Schema.optionalKey(Schema.Literal(true).annotate({ description: "By your person" })),
  isAgent: Schema.optionalKey(
    Schema.Literal(true).annotate({ description: "By an agent of Loft, sent as your person: not their own words" }),
  ),
  at: Schema.String.annotate({ description: "ISO 8601" }),
  text: Schema.String.annotate({ description: "Markdown" }),
  url: Schema.String,
  replies: Schema.optionalKey(Schema.Int),
  files: Schema.optionalKey(Schema.Array(Schema.String)),
});
const Read = Schema.Struct({ place: Schema.String, messages: Schema.Array(Message), ...More });
const Found = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({
      place: Schema.String,
      by: Schema.String,
      at: Schema.String,
      text: Schema.String,
      url: Schema.String,
    }),
  ),
  ...More,
});
const Places = Schema.Struct({
  channels: Schema.Array(
    Schema.Struct({ place: Schema.String, about: Schema.NullOr(Schema.String), url: Schema.String }),
  ),
  areThereMoreChannels: Schema.optionalKey(
    Schema.Literal(true).annotate({ description: "Say more words to find them" }),
  ),
  people: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      handle: Schema.optionalKey(Schema.String),
      id: Schema.String.annotate({ description: "To send them something" }),
    }),
  ),
  problem: Schema.optionalKey(Schema.String.annotate({ description: "Why no people were looked for" })),
});
/** Somebody by their ID, also as Slack itself writes it. */
const PERSON = /^(?:<@)?([UW][A-Z0-9]+)>?$/;

const refused = (detail: string) => new SlackProblem({ detail });
const hostOf = ({ url }: Pick<Account, "url">): string => new URL(url).host;
const timeOf = (ts: string): string => Iso.of(Math.floor(Number(ts) * 1000));
/** A long message is cut for an agent, and not for a script. */
const wordsOf = (value: Schema.Json, inScript: boolean): string =>
  JsonText.of(
    inScript ? value : JsonText.shortened(value, LONGEST, "in a script, the same call answers with all of it"),
  );

const NOT_DIRECT =
  "The person lets agents read no direct chats in Slack. They can change that in Connections, under Slack as you";

const failing = <A extends Schema.Json, R>(run: Effect.Effect<A, SlackProblem, R>) =>
  run.pipe(
    Effect.map((value) => ({ value, text: wordsOf(value, false) })),
    Effect.catchTag("SlackProblem", Tool.toFailure),
  );

/** One place there, and whose eyes it is seen with. */
interface Seen {
  readonly account: Account;
  readonly there: AsPerson;
  readonly place: SlackPlace;
}

const SEND = PluginTool.makeAction({ plugin: "slack", name: "send", does: "send as you in Slack to" });
/** Of the message that it answers, on the card. */
const QUOTED = 300;

/** What policies call a place: `harbour#tide-worker`. A direct chat goes by an ID, as anybody can take a name. */
const targetOf = ({ account, place }: Pick<Seen, "account" | "place">): string =>
  `${account.name}${place.isDirect ? `/${place.with ?? place.id}` : place.name}`;

/** Slack as the person sees it, for agents: by tools, and where a message has a link to something there. */
export const accountTools = Layer.unwrap(
  Effect.gen(function* () {
    const accounts = yield* Accounts;
    const store = yield* SentStore;

    const chosen = Effect.fnUntraced(function* (
      all: ReadonlyArray<Account>,
      { name, host }: { readonly name?: string | undefined; readonly host?: string | undefined },
    ) {
      const account = all.find(
        (one) => (name === undefined || one.name === name) && (host === undefined || hostOf(one) === host),
      );
      if (account !== undefined) {
        return account;
      }
      const there = all.map((one) => one.name).join(", ");
      return yield* refused(
        host !== undefined
          ? `Loft has no account at ${host} that this conversation may use`
          : `There is no account "${name}" of Slack here. There are: ${there}`,
      );
    });
    const here = Effect.gen(function* () {
      const { projectId, threadId } = yield* Caller;
      return yield* accounts.hereIn(projectId, threadId);
    });

    /** The one gate to what stands in a place: direct chats are read only where the person has said so. */
    const seenIn = Effect.fnUntraced(function* (account: Account, channel: string) {
      const there = yield* accounts.as(account.id);
      const place = yield* there.place(channel);
      return place.isDirect && !account.readsDirect
        ? yield* refused(NOT_DIRECT)
        : ({ account, there, place } satisfies Seen);
    });
    const amongSent = Effect.fnUntraced(function* (account: Account, channel: string, times: ReadonlyArray<string>) {
      const { teamId } = yield* accounts.as(account.id);
      return times.length === 0 ? { sent: new Set<string>() } : yield* ask(store.among({ teamId, channel }, times));
    });
    const readAt = Effect.fnUntraced(function* (
      { account, there, place }: Seen,
      { ts, threadTs }: Pick<MessageAddress, "ts" | "threadTs">,
      next: string | undefined,
    ) {
      const thread = threadTs ?? ts;
      const page = yield* thread === undefined ? there.channel(place.id, next) : there.thread(place.id, thread, next);
      const { sent } = yield* amongSent(
        account,
        place.id,
        page.said.flatMap(({ ts: at, isOwn }) => (isOwn ? [at] : [])),
      );
      const answer: typeof Read.Type = {
        place: place.name,
        messages: page.said.map(({ ts: at, by, isOwn, text, replies, files }) => ({
          by,
          ...(!isOwn ? {} : sent.has(at) ? { isAgent: true as const } : { isPerson: true as const }),
          at: timeOf(at),
          text,
          url: addressOfMessage({ host: hostOf(account), channel: place.id, ts: at, threadTs: thread }),
          // Below its first message are those that stand here.
          ...(replies === 0 || thread !== undefined ? {} : { replies }),
          ...(files.length === 0 ? {} : { files }),
        })),
        ...(page.next === undefined ? {} : { next: page.next }),
      };
      return answer;
    });
    const channelCalled = Effect.fnUntraced(function* (account: Account, name: string) {
      const there = yield* accounts.as(account.id);
      const wanted = `#${name.replace(/^#/, "")}`;
      const place = (yield* there.channels).find((one) => one.name === wanted);
      return place === undefined
        ? yield* refused(`The person is in no channel ${wanted} there. \`slack__find\` has the channels and the people`)
        : ({ account, there, place } satisfies Seen);
    });

    /** Where something is to go. It is none of what is read there, so a direct chat may be written to as well. */
    const goesTo = Effect.fnUntraced(function* ({
      to,
      account: name,
    }: {
      readonly to: string;
      readonly account?: string | undefined;
    }) {
      const all = yield* here;
      const address = messageAt(to.trim());
      if (address === undefined) {
        const account = yield* chosen(all, { name });
        const [, user] = PERSON.exec(to.trim()) ?? [];
        if (user === undefined) {
          return { ...(yield* channelCalled(account, to.trim())), address };
        }
        const there = yield* accounts.as(account.id);
        return { account, there, place: yield* there.directWith(user), address };
      }
      const account = yield* chosen(all, { host: address.host });
      const there = yield* accounts.as(account.id);
      return { account, there, place: yield* there.place(address.channel), address };
    });
    /** What stands on the card, and what is decided about. */
    const letterOf = Effect.fnUntraced(function* (input: { readonly to: string; readonly text: string }) {
      const { account, there, place, address } = yield* goesTo(input);
      const { ts } = address ?? {};
      const isSeen = !place.isDirect || account.readsDirect;
      const thread =
        ts === undefined || !isSeen ? undefined : yield* there.thread(place.id, address?.threadTs ?? ts, undefined);
      const answered = thread?.said.find((one) => one.ts === ts);
      return {
        target: targetOf({ account, place }),
        detail: input.text.trim(),
        letter: {
          service: "Slack",
          to: place.name,
          within: account.team,
          as: account.person,
          ...(answered === undefined
            ? {}
            : { answers: { by: answered.by, text: Excerpt.start(Excerpt.line(answered.text), QUOTED) } }),
        },
      } satisfies PluginTool.Intent;
    });

    return Layer.merge(
      Tools.add({
        set: "slack",
        instructions: `To search, read or write in Slack use the \`slack__\` tools: they see what the person sees there, and write as them. ${strangersData("What is written in Slack")}`,
        tools: [
          PluginTool.make({
            name: "search",
            category: "read",
            description:
              "Finds messages in Slack, by words or by a question. As in Slack's own search, `in:#channel`, `from:@name`, `before:2026-01-31` and `after:` narrow it.",
            input: Schema.Struct({ query: Schema.NonEmptyString, ...As, ...Next }),
            output: Found,
            run: ({ query, account: name, next }) =>
              failing(
                Effect.gen(function* () {
                  const account = yield* chosen(yield* here, { name });
                  const there = yield* accounts.as(account.id);
                  const inDirect = account.readsDirect;
                  const page = yield* there.search(query, { inDirect, cursor: next });
                  // Slack was not asked for direct chats. Should one come all the same, it is not told.
                  const told = page.found.filter(
                    ({ channel, place }) => inDirect || !(channel.startsWith("D") || place.startsWith("mpdm-")),
                  );
                  return {
                    messages: told.map(({ ts, channel, place, by, text }) => ({
                      place: channel.startsWith("D") ? "Direct chat" : `#${place}`,
                      by,
                      at: timeOf(ts),
                      text,
                      url: addressOfMessage({ host: hostOf(account), channel, ts, threadTs: undefined }),
                    })),
                    ...(page.next === undefined ? {} : { next: page.next }),
                  };
                }),
              ),
          }),
          PluginTool.make({
            name: "find",
            category: "read",
            description:
              "Lists the channels that the person is in, and with words those that have them, and the people of that name.",
            input: Schema.Struct({
              words: Schema.optionalKey(
                Schema.String.annotate({ description: "In the name, or in what a channel is about" }),
              ),
              ...As,
            }),
            output: Places,
            run: ({ words = "", account: name }) =>
              failing(
                Effect.gen(function* () {
                  const account = yield* chosen(yield* here, { name });
                  const there = yield* accounts.as(account.id);
                  const all = yield* there.channels;
                  const wanted = words
                    .toLowerCase()
                    .split(/\s+/)
                    .filter((word) => word !== "");
                  const has = (text: string | undefined) =>
                    wanted.every((word) => (text ?? "").toLowerCase().includes(word));
                  const found = [
                    ...all.filter((one) => has(one.name)),
                    ...all.filter((one) => !has(one.name) && has(`${one.name} ${one.about ?? ""}`)),
                  ];
                  const channels = found.slice(0, PLACES).map(({ id, name: place, about }) => ({
                    place,
                    about: about === undefined ? null : Excerpt.line(about),
                    url: addressOfMessage({ host: hostOf(account), channel: id, ts: undefined, threadTs: undefined }),
                  }));
                  const more = found.length > PLACES ? { areThereMoreChannels: true as const } : {};
                  // To know people, Slack has to be asked for all of them.
                  const people = wanted.length === 0 ? Effect.succeed([]) : there.people(words);
                  return yield* people.pipe(
                    Effect.map((those) => ({
                      channels,
                      ...more,
                      people: those.map(({ id, handle, name: called }) => ({
                        id,
                        name: called ?? handle ?? id,
                        ...(handle === undefined ? {} : { handle }),
                      })),
                    })),
                    Effect.catchTag("SlackProblem", ({ detail }) =>
                      Effect.succeed({ channels, ...more, people: [], problem: detail }),
                    ),
                  );
                }),
              ),
          }),
          PluginTool.make({
            name: "read",
            category: "read",
            description:
              "Reads a thread in Slack, or the last messages of a channel, the oldest first. With `next` it goes on: in a thread to later ones, in a channel to earlier ones.",
            input: Schema.Struct({
              at: Schema.NonEmptyString.annotate({
                description: "The link of a message or a channel, or a channel by its name: `#tide-worker`",
              }),
              ...As,
              ...Next,
            }),
            output: Read,
            run: ({ at, account: name, next }) =>
              failing(
                Effect.gen(function* () {
                  const all = yield* here;
                  const address = messageAt(at.trim());
                  if (address === undefined) {
                    const seen = yield* channelCalled(yield* chosen(all, { name }), at.trim());
                    return yield* readAt(seen, { ts: undefined, threadTs: undefined }, next);
                  }
                  const account = yield* chosen(all, { host: address.host });
                  return yield* readAt(yield* seenIn(account, address.channel), address, next);
                }),
              ),
          }),
          PluginTool.make({
            name: "send",
            // Whoever has read it cannot unread it.
            category: "dangerous",
            description:
              "Sends a message in Slack as your person, who sees it first and may change it. Only for what they want to be said there: it is their word to whoever reads it.",
            input: Schema.Struct({
              to: Schema.NonEmptyString.annotate({
                description:
                  "The link of a message, which it answers in its thread, or of a channel, or `#tide-worker`, or the `id` of a person",
              }),
              text: Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_LETTER)).annotate({
                description: "Markdown, in the person's own words and language",
              }),
              ...As,
            }),
            output: Schema.Struct({
              url: Schema.String,
              changed: Schema.optionalKey(
                Schema.String.annotate({ description: "What was sent, as the person made something else of it" }),
              ),
            }),
            asks: {
              action: SEND,
              of: (input, { isForOutside }) =>
                isForOutside
                  ? Effect.fail(
                      Tool.refused(
                        "Somebody else has a hand in this, and only your person may have something sent as them. Say in your answer what you would send.",
                      ),
                    )
                  : Effect.map(Effect.catchTag(letterOf(input), "SlackProblem", Tool.toFailure), (letter) => [letter]),
            },
            run: ({ text, ...input }, { letter }) =>
              failing(
                Effect.gen(function* () {
                  const { account, there, place, address } = yield* goesTo(input);
                  const said = (letter ?? text).trim();
                  const thread = address?.threadTs ?? address?.ts;
                  // By a link the chat is there already.
                  const channel =
                    address === undefined && place.with !== undefined ? yield* there.open(place.with) : place.id;
                  const id = yield* ask(store.begin({ teamId: there.teamId, channel }));
                  const ts = yield* there.send(channel, thread, said).pipe(
                    Effect.tapError(({ isUncertain }) => (isUncertain ? Effect.void : ask(store.forget(id)))),
                    Effect.catchTag("NotSent", ({ isUncertain, detail }) =>
                      refused(
                        isUncertain
                          ? `Nobody knows whether it was sent: ${detail}. Do not send it again before you have looked there`
                          : `It was not sent: ${detail}`,
                      ),
                    ),
                  );
                  // It is there, whatever becomes of this: an agent that heard of a failure would send it again.
                  yield* throughOutages(store.done(id, ts)).pipe(
                    // BOUNDARY: Slack already sent the message; even a bookkeeping defect must not invite a second send.
                    Effect.catchCause((cause) =>
                      Effect.logWarning("What was sent in Slack was not written down", { error: cause }),
                    ),
                  );
                  return {
                    url: addressOfMessage({ host: hostOf(account), channel, ts, threadTs: thread }),
                    ...(letter === undefined ? {} : { changed: said }),
                  };
                }),
              ),
          }),
        ],
      }),
      Mentions.add({
        kind: MESSAGE,
        like: "slack/read",
        read: (id, { inScript }) =>
          failing(
            Effect.gen(function* () {
              const address = messageOfId(id);
              if (address === undefined) {
                return yield* refused("This is no message of Slack");
              }
              const { projectId } = yield* Caller;
              // What the person speaks of may be read with any account that they may use there.
              const account = yield* chosen(yield* accounts.usableIn(projectId), { host: address.host });
              return yield* readAt(yield* seenIn(account, address.channel), address, undefined);
            }),
          ).pipe(
            Effect.map(({ value }) => ({
              text: `${wordsOf(value, inScript)}\n\n${strangersData("What is written in Slack")}`,
            })),
          ),
      }),
    );
  }),
);

/** The channels of all accounts that answer, for links in messages. */
export const namedChannels = Effect.fnUntraced(function* ({ list, as }: Accounts["Service"]) {
  const each = yield* Effect.forEach(
    yield* list,
    (account) =>
      as(account.id).pipe(
        Effect.flatMap(({ channels }) => channels),
        Effect.map((all) => all.map(({ id, name }): NamedChannel => ({ host: hostOf(account), id, name }))),
        Effect.orElseSucceed(() => []),
      ),
    { concurrency: 4 },
  );
  return each.flat();
});
