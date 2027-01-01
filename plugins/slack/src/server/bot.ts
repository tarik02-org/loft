import { namesOf, originalOf } from "@loft/domain/Who";
import type { Known } from "@loft/domain/Who";
import * as SlackChat from "@effect/chat-slack/SlackChat";
import { SlackWebApi } from "@effect/chat-slack/SlackWebApi";
import * as Chat from "effect/chat/Chat";
import { Registry } from "effect/chat/ChatAdapter";
import { ChatError, InvalidResponse } from "effect/chat/ChatError";
import { ChatHandler, NotAccepted } from "effect/chat/ChatHandler";
import { Late } from "effect/chat/ChatInteraction";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import { ChatChanges } from "@loft/plugin-chat/contract/Connections";
import * as UrlPath from "@loft/utils/UrlPath";

import { LATER_SCOPES } from "../manifest.ts";
import { PLUGIN } from "../Workspace.ts";
import type { Bot, OfWorkspace, Told } from "./Bots.ts";
import { makeAgentsWords } from "./agentsWords.ts";
import { atWorkIn, editingInstead } from "./atWork.ts";
import { makePeople } from "./people.ts";
import { changeIn } from "./changes.ts";
import { scopesIn } from "./checking.ts";
import { allIn, fieldsOf } from "./fields.ts";
import { reactingWith } from "./reacting.ts";
import { isFromElsewhere, isShare, sharedIn } from "./sharing.ts";
import { readMessage } from "./showing.ts";
import type { Written } from "./showing.ts";
import { READ_LATER, signedWith } from "./slackHttp.ts";

const isDirect = Schema.is(
  Schema.Struct({ channel: Schema.Struct({ is_im: Schema.Literal(true), user: Schema.NonEmptyString }) }),
);
const decodeChannelName = Schema.decodeUnknownEffect(
  Schema.Struct({ channel: Schema.Struct({ name: Schema.NonEmptyString }) }),
);
const unreadableChannel = () =>
  new ChatError({ platform: PLUGIN, op: "channel", reason: new InvalidResponse({ detail: "unreadable_channel" }) });
/** A page of the channels that the bot is in. */
const decodeChannels = Schema.decodeUnknownEffect(
  Schema.Struct({
    channels: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
    response_metadata: Schema.optionalKey(Schema.Struct({ next_cursor: Schema.optionalKey(Schema.String) })),
  }),
);
/** Of a page, as many as Slack recommends at most. */
const CHANNELS_AT_ONCE = 200;
const isLate = Schema.is(Late);
/** Of how many direct chats it is known whose they are. */
const MOST_DIRECT = 1000;
const CHANNEL_KEPT_FOR = Duration.minutes(10);
const MOST_CHANNELS = 1000;
const ofApp = Schema.is(Schema.Struct({ api_app_id: Schema.String }));

/** Speaks to Slack for one workspace, until the scope closes. */
export const makeBot = Effect.fn("makeBot")(function* ({ teamId, appId, name, url, botToken }: OfWorkspace) {
  /** Slack says it with each answer. An app may be given more at any time, and has the same token then. */
  let granted: ReadonlySet<string> | undefined;
  const http = HttpClient.tap(yield* signedWith(botToken), ({ headers }) =>
    Effect.sync(() => {
      const scopes = headers["x-oauth-scopes"];
      granted = scopes === undefined ? granted : scopesIn(scopes);
    }),
  );
  const lacks = Effect.sync(() => (granted === undefined ? [] : LATER_SCOPES.filter((one) => !granted?.has(one))));
  const services = yield* Layer.build(
    SlackChat.layer({ botToken: Redacted.make(READ_LATER), teamId }).pipe(
      Layer.provideMerge(Chat.layer),
      Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    ),
  );
  const slack = Context.get(services, SlackChat.SlackChat);
  const api = Context.get(services, SlackWebApi);
  const agentsWords = yield* makeAgentsWords(teamId);
  const adapter = agentsWords.readBack(
    editingInstead(yield* Effect.orDie(Context.get(services, Registry).get(PLUGIN))),
  );

  const who = yield* makePeople({ api, teamId, placeName: name });

  /** What a channel is called, asked once in ten minutes. A failure is not kept. */
  const channelNames = yield* Cache.makeWith(
    Effect.fnUntraced(function* (id: string) {
      const answer = yield* api.call("conversations.info", { channel: id });
      const { channel: info } = yield* Effect.catchTag(decodeChannelName(answer), "SchemaError", unreadableChannel);
      return info.name;
    }),
    {
      capacity: MOST_CHANNELS,
      timeToLive: Exit.match({ onSuccess: () => CHANNEL_KEPT_FOR, onFailure: () => Duration.zero }),
    },
  );
  const channelName = (id: string) => Cache.get(channelNames, id);

  /** Whose a direct chat is never changes. */
  const partners = yield* Cache.makeWith(
    (channel: string) =>
      Effect.map(api.call("conversations.info", { channel }), (answer) =>
        isDirect(answer) ? answer.channel.user : null,
      ),
    {
      capacity: MOST_DIRECT,
      timeToLive: Exit.match({ onSuccess: () => Duration.infinity, onFailure: () => Duration.zero }),
    },
  );

  const event = Effect.fnUntraced(function* (
    envelope: Schema.Json,
  ): Effect.fn.Return<undefined, NotAccepted, ChatHandler | ChatChanges> {
    const { handle } = yield* ChatHandler;
    const [botUserId, botId] = yield* Effect.all([slack.botUserId, slack.botId]).pipe(
      Effect.tapError((error) => Effect.logWarning("Slack does not say who the bot is", { error })),
      Effect.catchTag("ChatError", () => new NotAccepted({})),
    );
    const self = { teamId, botUserId, botId };
    const change = changeIn(envelope, self);
    if (change !== undefined) {
      const { changed, deleted } = yield* ChatChanges;
      const { at, event: about } = change;
      yield* at === undefined
        ? deleted(about)
        : Effect.flatMap(agentsWords.heard(about.message), (message) => changed({ ...about, message }, at));
      return undefined;
    }
    const events = SlackChat.normalize(envelope, self);
    yield* Effect.forEach(
      events.filter((one) => one._tag !== "MessageCreated" || !one.message.author.isSelf),
      (one) =>
        one._tag === "MessageCreated"
          ? Effect.flatMap(agentsWords.heard(one.message), (message) => handle({ ...one, message }))
          : handle(one),
      { discard: true },
    );
    return undefined;
  });
  const press = Effect.fnUntraced(function* (payload: Schema.Json) {
    const answer = yield* slack.interaction(payload);
    return isLate(answer) ? yield* new NotAccepted({}) : answer;
  });

  /** People and channels are called by their names in it, and so is the bot itself where the words are somebody else's. */
  const read = (written: Written, self: string) => readMessage(written, { self, who, channel: channelName });
  const readable: Bot["readable"] = Effect.fnUntraced(function* ({ text, author, raw }) {
    if (author.isSelf) {
      // What the bot wrote itself is Markdown already.
      return text;
    }
    const { blocks, attachments } = fieldsOf(raw);
    const self = yield* slack.botUserId;
    const all = allIn(attachments);
    if (!author.isBot) {
      // What a person shares is no word of theirs.
      const own = all.filter((one) => !isShare(one));
      return yield* read({ text, blocks, attachments: own, isOfPerson: true }, self);
    }
    // An app says what it has to say in attachments too, but not in those that came with a link.
    const [own, others] = [all.filter((one) => !isFromElsewhere(one)), all.filter(isFromElsewhere)];
    const said = yield* read({ text, blocks, attachments: own, isOfPerson: false }, self);
    const shown = others.length === 0 ? "" : yield* read({ text: "", attachments: others, isOfPerson: false }, self);
    return [said, shown.replaceAll(/^/gm, "> ")].filter((one) => one !== "" && one !== "> ").join("\n\n");
  });
  const forwarded: Bot["forwarded"] = Effect.fnUntraced(function* (message) {
    // Only people share messages. An app writes into its own whatever it likes.
    const shared = message.author.isBot || message.author.isSelf ? undefined : sharedIn(message.raw);
    if (shared === undefined) {
      return undefined;
    }
    const { authorId, authorName, channel, at, files } = shared;
    const text = yield* read(shared.written, "");
    const note = (yield* readable(message)).trim();
    const names = namesOf({ name: authorName });
    // Slack says whose it is also where it does not say who that is, such as of somebody in another workspace.
    const writer =
      authorId === undefined
        ? undefined
        : yield* who(authorId).pipe(
            Effect.map(({ known }) => known),
            Effect.orElseSucceed((): Known => ({
              service: PLUGIN,
              place: teamId,
              placeName: name,
              id: authorId,
              ...names,
            })),
          );
    const place = namesOf({ name: channel === undefined ? undefined : `#${channel}` });
    return {
      text: text === "" && files.length === 0 ? "(A shared message that Loft cannot read.)" : text,
      files,
      facts: {
        ...(writer === undefined ? names : { writer }),
        ...(channel === undefined && shared.url === undefined
          ? {}
          : { from: { ...place, ...(shared.url === undefined ? {} : { url: shared.url }) } }),
        ...(at === undefined ? {} : { at }),
        ...(note === "" ? {} : { note }),
      },
    };
  });

  const bot: Bot = {
    slack,
    adapter,
    who,
    aloneWith: (thread) => {
      const channel = Option.getOrUndefined(SlackChat.parts(thread))?.channel;
      // Slack calls only those of two so. One of several is a channel of another kind.
      return channel?.startsWith("D") === true ? Cache.get(partners, channel) : Effect.succeed(null);
    },
    // With what is shared in it, for whoever does not ask for that by itself.
    readable: Effect.fnUntraced(function* (message) {
      const passedOn = yield* forwarded(message);
      const own = yield* readable(message);
      if (passedOn === undefined) {
        return own;
      }
      const { facts, text } = passedOn;
      const head = `Forwarded from ${originalOf(facts)}`;
      return [own, text === "" ? `${head}.` : `${head}:\n\n${text.replaceAll(/^/gm, "> ")}`]
        .filter((one) => one !== "")
        .join("\n\n");
    }),
    channels: Stream.paginate("", (cursor) =>
      api
        .call("users.conversations", {
          types: "public_channel,private_channel",
          exclude_archived: true,
          limit: CHANNELS_AT_ONCE,
          ...(cursor === "" ? {} : { cursor }),
        })
        .pipe(
          Effect.flatMap((answer) => Effect.catchTag(decodeChannels(answer), "SchemaError", unreadableChannel)),
          Effect.map(({ channels, response_metadata: { next_cursor: next = "" } = {} }) => [
            channels.map(({ id, name: called }) => ({
              thread: SlackChat.thread({ team: teamId, channel: id }),
              name: called,
            })),
            next === "" ? Option.none() : Option.some(next),
          ]),
        ),
    ).pipe(Stream.runCollect),
    forwarded,
    lacks,
    reacting: Effect.map(lacks, (missing) => (missing.includes("reactions:write") ? undefined : reactingWith(api))),
    atWork: (thread) => atWorkIn(api, thread),
    notifying: (users) => SlackChat.withPostOptions({ notify: { users } }),
    linkTo: (thread, messageId) =>
      Option.match(SlackChat.parts(thread), {
        onNone: () => null,
        onSome: ({ channel, threadTs }) => {
          const at = messageId ?? threadTs;
          const page = `${url.replace(/\/$/, "")}/archives/${channel}`;
          const isReply = threadTs !== undefined && at !== threadTs;
          return at === undefined
            ? page
            : `${page}/p${at.replace(".", "")}${isReply ? UrlPath.make`?thread_ts=${threadTs}&cid=${channel}` : ""}`;
        },
      }),
    take: Effect.fn("Slack.take")(function* (told: Told) {
      const said = told._tag === "Event" ? told.envelope : told.payload;
      // Of another app, or of no form that Slack has: sending it again would change nothing.
      if (!ofApp(said) || said.api_app_id !== appId) {
        return undefined;
      }
      return yield* told._tag === "Event" ? event(said) : press(said);
    }),
    test: Effect.asVoid(api.call("auth.test", {})),
  };
  return bot;
});
