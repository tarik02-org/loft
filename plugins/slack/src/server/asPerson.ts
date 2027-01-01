import * as SlackWebApi from "@effect/chat-slack/SlackWebApi";
import { calledOf } from "@loft/domain/Who";
import type { ChatError } from "effect/chat/ChatError";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";

import { SlackProblem } from "../Workspace.ts";
import type { StoredAccount } from "./AccountStore.ts";
import { refusalOf } from "./checking.ts";
import { makeDirectory } from "./directory.ts";
import { allIn, fieldsOf, textIn } from "./fields.ts";
import type { Fields } from "./fields.ts";
import { makePeople } from "./people.ts";
import { readMessage } from "./showing.ts";
import { READ_LATER, signedWith } from "./slackHttp.ts";

/** The most messages in one answer: more are a page further. */
const MESSAGES = 50;
/** Slack takes no more for a page of a search. */
const FOUND = 20;
/** Of places in a page, and how many pages are looked through. */
const PLACES = 200;
const PAGES = 10;
const KEPT_FOR = Duration.minutes(10);
const MOST_PLACES = 1000;

/** Where people write. A direct chat is one of several people too. */
export interface SlackPlace {
  readonly id: string;
  /** `#tide-worker`, or whom a direct chat is with. */
  readonly name: string;
  readonly isDirect: boolean;
  /** The ID of the one person that a direct chat is with. */
  readonly with: string | undefined;
  /** What a channel says that it is about. */
  readonly about: string | undefined;
}

/** A message as agents get it. */
export interface SlackSaid {
  readonly ts: string;
  readonly by: string;
  /** Whether the person's own account wrote it. */
  readonly isOwn: boolean;
  readonly text: string;
  /** How many answers are below it. */
  readonly replies: number;
  readonly files: ReadonlyArray<string>;
}

export interface SlackFound {
  readonly ts: string;
  readonly by: string;
  readonly channel: string;
  readonly place: string;
  readonly text: string;
}

const Place = Schema.Struct({
  id: Schema.String,
  name: Schema.optionalKey(Schema.String),
  is_im: Schema.optionalKey(Schema.Boolean),
  is_mpim: Schema.optionalKey(Schema.Boolean),
  /** With whom a direct chat is. */
  user: Schema.optionalKey(Schema.String),
  topic: Schema.optionalKey(Schema.Struct({ value: Schema.String })),
  purpose: Schema.optionalKey(Schema.Struct({ value: Schema.String })),
});
const decodeOpened = Schema.decodeUnknownEffect(Schema.Struct({ channel: Schema.Struct({ id: Schema.String }) }));
const decodeInfo = Schema.decodeUnknownEffect(Schema.Struct({ channel: Place }));
const decodePlaces = Schema.decodeUnknownEffect(Schema.Struct({ channels: Schema.Array(Place) }));
const decodeMessages = Schema.decodeUnknownEffect(
  Schema.Struct({ messages: Schema.Array(Schema.Unknown), has_more: Schema.optionalKey(Schema.Boolean) }),
);
const decodeFound = Schema.decodeUnknownEffect(
  Schema.Struct({ results: Schema.Struct({ messages: Schema.optionalKey(Schema.Array(Schema.Unknown)) }) }),
);
const nextIn = (answer: Schema.Json): string | undefined => {
  const next = textIn(fieldsOf(fieldsOf(answer)["response_metadata"]), "next_cursor");
  return next === "" ? undefined : next;
};

const problem = (detail: string) => new SlackProblem({ detail });
const unreadable = () => problem("Slack answered with something that Loft cannot read");

/** What Slack says that it does not do, in words for the person and their agent. */
const REFUSED: Readonly<Record<string, string>> = {
  missing_scope:
    "The app in Slack may not do this. Its manifest of today is in Connections, under Slack: the person puts it into the app and installs it again",
  channel_not_found: "There is no such place in Slack, or the person does not see it",
  user_not_found: "There is no such person in Slack",
  thread_not_found: "There is no such thread in Slack",
  message_not_found: "There is no such message in Slack",
  not_in_channel: "The person is not in this channel",
  is_archived: "This channel is archived",
  restricted_action: "Slack does not let the person write there",
  msg_too_long: "This is longer than Slack takes",
  user_is_restricted: "Slack does not let guests do this",
  feature_not_enabled: "Slack's search is not there for this workspace",
  assistant_search_context_disabled: "Slack's search is not there for this workspace",
};
const wordsFor = (error: ChatError): string => {
  const { reason, retryAfter } = error;
  if (reason._tag === "RateLimited") {
    const seconds = retryAfter === undefined ? 60 : Math.ceil(Duration.toSeconds(retryAfter));
    return `Slack takes no more requests for now. Try again in ${seconds} seconds`;
  }
  return REFUSED[reason.detail ?? ""] ?? refusalOf(error) ?? "Slack did not answer. Try it again in a while";
};

/** It was not sent, or nobody knows: Slack may have it, though it did not say so. */
export class NotSent extends Schema.TaggedError<NotSent>()("NotSent", {
  isUncertain: Schema.Boolean,
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
const decodeSent = Schema.decodeUnknownEffect(Schema.Struct({ ts: Schema.String }));

/** What was heard of the account by asking something: that Slack took it, that it does not, or that there was no answer. */
export type Heard = { readonly _tag: "Took" } | { readonly _tag: "Refused" | "Silent"; readonly why: string };

const isMessage = (fields: Fields): boolean => textIn(fields, "ts") !== undefined;

/** Asks Slack as the person. */
export const makeAsPerson = Effect.fn("makeAsPerson")(function* (
  { credential, teamId, userId, team }: Pick<StoredAccount, "credential" | "teamId" | "userId" | "team">,
  hear: (heard: Heard) => Effect.Effect<void>,
) {
  const http = yield* signedWith(credential);
  const api = yield* SlackWebApi.make({ botToken: Redacted.make(READ_LATER) }).pipe(
    Effect.provideService(HttpClient.HttpClient, http),
  );
  const workplace = { api, teamId, placeName: team };
  const who = yield* makePeople(workplace);
  const search = yield* makeDirectory(workplace);

  /** An agent is told at once that Slack takes no more, and may do something else meanwhile. */
  const call = (method: string, body: Readonly<Record<string, unknown>>) =>
    api.call(method, body, { retry: false }).pipe(
      Effect.tap(() => hear({ _tag: "Took" })),
      Effect.tapError((error) => {
        const { _tag } = error.reason;
        return _tag === "Unauthenticated"
          ? hear({ _tag: "Refused", why: wordsFor(error) })
          : _tag === "Transport" || _tag === "PlatformUnavailable"
            ? hear({ _tag: "Silent", why: "Slack does not answer" })
            : hear({ _tag: "Took" });
      }),
      Effect.catchTag("ChatError", (error) => problem(wordsFor(error))),
    );
  const nameOf = (id: string) =>
    who(id).pipe(
      Effect.map(({ known }) => calledOf(known)),
      Effect.orElseSucceed(() => "somebody"),
    );

  const placeFrom = Effect.fnUntraced(function* ({
    id,
    name,
    is_im,
    is_mpim,
    user,
    topic,
    purpose,
  }: typeof Place.Type) {
    const isDirect = is_im === true || is_mpim === true;
    const about = [topic?.value, purpose?.value].find((text) => text !== undefined && text.trim() !== "");
    const place: SlackPlace = {
      id,
      name: user !== undefined ? yield* nameOf(user) : isDirect ? "several people" : `#${name ?? id}`,
      isDirect,
      with: user,
      about,
    };
    return place;
  });
  const known = yield* Cache.makeWith(
    (channel: string) =>
      call("conversations.info", { channel }).pipe(
        Effect.flatMap((answer) => Effect.catchTag(decodeInfo(answer), "SchemaError", unreadable)),
        Effect.flatMap((answer) => placeFrom(answer.channel)),
      ),
    {
      capacity: MOST_PLACES,
      timeToLive: Exit.match({ onSuccess: () => KEPT_FOR, onFailure: () => Duration.zero }),
    },
  );
  /** The channels that the person is in. */
  const channels = yield* Effect.cachedWithTTL(
    Effect.gen(function* () {
      const all: Array<SlackPlace> = [];
      let cursor: string | undefined;
      for (let page = 0; page < PAGES; page += 1) {
        const answer: Schema.Json = yield* call("users.conversations", {
          types: "public_channel,private_channel",
          exclude_archived: true,
          limit: PLACES,
          cursor,
        });
        const { channels: some } = yield* Effect.catchTag(decodePlaces(answer), "SchemaError", unreadable);
        all.push(...(yield* Effect.forEach(some, placeFrom)));
        cursor = nextIn(answer);
        if (cursor === undefined) {
          break;
        }
      }
      return all;
    }),
    KEPT_FOR,
  );

  const channelName = (id: string) =>
    Cache.get(known, id).pipe(
      Effect.flatMap((place) =>
        !place.isDirect && place.name.startsWith("#") ? Effect.succeed(place.name.slice(1)) : Effect.fail(unreadable()),
      ),
    );

  const saidIn = Effect.fnUntraced(function* (raw: unknown) {
    const fields = fieldsOf(raw);
    const [ts = "", user, bot, text = "", name] = ["ts", "user", "bot_id", "text", "username"].map((one) =>
      textIn(fields, one),
    );
    const author = user ?? bot;
    const said: SlackSaid = {
      ts,
      by: author === undefined ? (name ?? "somebody") : yield* nameOf(author),
      isOwn: user === userId,
      text: yield* readMessage(
        { text, blocks: fields["blocks"], attachments: fields["attachments"], isOfPerson: bot === undefined },
        { self: "", who, channel: channelName },
      ),
      replies: Option.getOrElse(asCount(fields["reply_count"]), () => 0),
      files: allIn(fields["files"]).map((file) => textIn(file, "name") ?? "a file"),
    };
    return said;
  });
  const messagesOf = Effect.fnUntraced(function* (answer: Schema.Json) {
    const { messages, has_more: hasMore = false } = yield* Effect.catchTag(
      decodeMessages(answer),
      "SchemaError",
      unreadable,
    );
    const all = messages.filter((one) => isMessage(fieldsOf(one)));
    return { said: yield* Effect.forEach(all, saidIn, { concurrency: 4 }), hasMore };
  });

  return {
    teamId,
    place: (channel: string) => Cache.get(known, channel),
    channels,
    /** Those with such a name. */
    people: (words: string) => Effect.catchTag(search(words), "PeopleProblem", ({ detail }) => problem(detail)),
    /** The direct chat with somebody, as far as it is known before there is one. */
    directWith: (user: string) =>
      who(user).pipe(
        Effect.map((person): SlackPlace => ({
          id: user,
          name: calledOf(person.known),
          isDirect: true,
          with: user,
          about: undefined,
        })),
        Effect.catchTag("ChatError", (error) => problem(wordsFor(error))),
      ),
    /** Answers with the ID of the direct chat with somebody, and starts it where there was none. */
    open: (user: string) =>
      call("conversations.open", { users: user }).pipe(
        Effect.flatMap((answer) => Effect.catchTag(decodeOpened(answer), "SchemaError", unreadable)),
        Effect.map(({ channel }) => channel.id),
      ),
    /** What was written in a channel, the oldest first: the last messages, or those before a time. */
    channel: Effect.fnUntraced(function* (channel: string, before: string | undefined) {
      const answer = yield* call("conversations.history", { channel, limit: MESSAGES, latest: before });
      const { said, hasMore } = yield* messagesOf(answer);
      const oldest = said.at(-1)?.ts;
      return { said: said.toReversed(), next: hasMore ? oldest : undefined };
    }),
    /** A thread from its first message on, or from where the last page ended. */
    thread: Effect.fnUntraced(function* (channel: string, ts: string, cursor: string | undefined) {
      const answer = yield* call("conversations.replies", { channel, ts, limit: MESSAGES, cursor });
      return { said: (yield* messagesOf(answer)).said, next: nextIn(answer) };
    }),
    /** Sends Markdown, and answers with the time by which Slack knows the message. It is never tried twice. */
    send: (channel: string, threadTs: string | undefined, text: string) =>
      api
        .call("chat.postMessage", { channel, markdown_text: text, thread_ts: threadTs }, { write: true, retry: false })
        .pipe(
          Effect.catchTag(
            "ChatError",
            (error) => new NotSent({ isUncertain: error.retry === "uncertain", detail: wordsFor(error) }),
          ),
          Effect.flatMap((answer) =>
            Effect.catchTag(
              decodeSent(answer),
              "SchemaError",
              () => new NotSent({ isUncertain: true, detail: "Slack said nothing of it" }),
            ),
          ),
          Effect.map(({ ts }) => ts),
        ),
    search: Effect.fnUntraced(function* (
      query: string,
      { inDirect, cursor }: { readonly inDirect: boolean; readonly cursor: string | undefined },
    ) {
      const answer = yield* call("assistant.search.context", {
        query,
        content_types: ["messages"],
        channel_types: ["public_channel", "private_channel", ...(inDirect ? ["im", "mpim"] : [])],
        include_bots: true,
        limit: FOUND,
        cursor,
      });
      const { results } = yield* Effect.catchTag(decodeFound(answer), "SchemaError", unreadable);
      const found = (results.messages ?? []).flatMap((one): ReadonlyArray<SlackFound> => {
        const fields = fieldsOf(one);
        const [ts, channel, place = "", by = "somebody", text = ""] = [
          "message_ts",
          "channel_id",
          "channel_name",
          "author_name",
          "content",
        ].map((name) => textIn(fields, name));
        return ts === undefined || channel === undefined ? [] : [{ ts, channel, place, by, text }];
      });
      return { found, next: nextIn(answer) };
    }),
  };
});
export type AsPerson = Effect.Success<ReturnType<typeof makeAsPerson>>;

const asCount = Schema.decodeUnknownOption(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)));
