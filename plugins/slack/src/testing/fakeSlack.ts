import * as JsonText from "@loft/utils/JsonText";
import { serveHere } from "@loft/utils/testing/serveHere";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Socket from "effect/socket/Socket";

import { LATER_SCOPES, SCOPES, USER_SCOPES } from "../manifest.ts";

export const BOT_TOKEN = "xoxb-made-up";
export const USER_TOKEN = "xoxp-made-up";
export const APP_TOKEN = "xapp-made-up";
export const SIGNING_SECRET = "what requests are signed with";
export const TEAM = "T0AC";
export const APP = "A0LOFT";
export const BOT = "U0LOFT";

const Answer = Schema.Struct({ envelope_id: Schema.String, payload: Schema.optionalKey(Schema.Json) });
const decodeAnswer = Schema.decodeUnknownSync(Schema.fromJsonString(Answer));

/** A connection that Loft has opened. */
export interface OpenSocket {
  readonly answers: Array<typeof Answer.Type>;
  readonly send: (frame: object) => Effect.Effect<void>;
  readonly close: Effect.Effect<void>;
  isOpen: boolean;
}

const user = (id: string, more: object = {}) => ({
  id,
  team_id: TEAM,
  name: id.toLowerCase(),
  profile: { display_name: "", real_name: `The ${id}` },
  is_bot: false,
  is_restricted: false,
  is_ultra_restricted: false,
  ...more,
});

/** What came by an event, as Slack sends it over either way. */
export const eventOf = (event: object, id = "Ev1") => ({
  type: "event_callback",
  token: "deprecated",
  team_id: TEAM,
  api_app_id: APP,
  event_id: id,
  event_time: 1_798_000_000,
  event,
});
export const messageOf = (text: string, ts: string, more: object = {}) =>
  eventOf({ type: "message", channel: "D0MIRA", channel_type: "im", user: "U0MIRA", text, ts, ...more }, `Ev${ts}`);
/** A press on a button that the adapter has made. */
export const pressOf = (id: string, value: string) => ({
  type: "block_actions",
  api_app_id: APP,
  team: { id: TEAM },
  user: { id: "U0MIRA" },
  trigger_id: "1.2",
  container: { type: "message", message_ts: "10.000100", channel_id: "D0MIRA" },
  channel: { id: "D0MIRA" },
  message: { ts: "10.000100" },
  actions: [{ type: "button", block_id: "chat1", action_id: id, value }],
});

/** What there is to read as Mira, who is in two channels and has two direct chats. */
const THREAD = "1789143307.000100";
export const readableByMira = () => ({
  places: [
    { id: "C0TIDE", name: "tide-worker", topic: { value: "" }, purpose: { value: "The worker of the tide tables" } },
    { id: "G0CRANE", name: "crane", is_private: true, topic: { value: "Tides at the crane" } },
    { id: "D0ROBIN", is_im: true, user: "U0ROBIN" },
    { id: "C0MANY", name: "mpdm-mira--robin--guest-1", is_mpim: true },
  ] as ReadonlyArray<{ readonly id: string; readonly [field: string]: unknown }>,
  messages: new Map<string, ReadonlyArray<object>>([
    [
      "C0TIDE",
      [
        { ts: THREAD, user: "U0HERE", text: "When do we deploy the *worker*?", thread_ts: THREAD, reply_count: 1 },
        { ts: "1789143400.000100", user: "U0MIRA", text: "After six, <@U0HERE>", thread_ts: THREAD },
        { ts: "1789143500.000100", user: "U0MIRA", text: "Good morning", files: [{ id: "F1", name: "tides.pdf" }] },
      ],
    ],
    ["D0ROBIN", [{ ts: THREAD, user: "U0ROBIN", text: "between the two of us" }]],
    ["C0MANY", [{ ts: THREAD, user: "U0ROBIN", text: "between the three of us" }]],
  ]),
});

/** A Slack with one workspace and one app in it, on this machine. Nothing here is of the real one. */
export const startSlack = Effect.fnUntraced(function* () {
  const now = {
    team: "acme",
    scopes: [...SCOPES, ...LATER_SCOPES] as ReadonlyArray<string>,
    /** What the person has granted, whose token is `USER_TOKEN`. */
    userScopes: [...USER_SCOPES] as ReadonlyArray<string>,
    refusesPerson: undefined as string | undefined,
    /** For how many seconds it takes no more of the person, if it does not. */
    limits: undefined as number | undefined,
    ...readableByMira(),
    /** Why it does not say to the person who is there. */
    refusesList: undefined as string | undefined,
    /** Why it does not take what the person sends. */
    refusesSending: undefined as string | undefined,
    /** What `auth.test` and `apps.connections.open` refuse with. */
    refusesBot: undefined as string | undefined,
    refusesApp: undefined as string | undefined,
    /** Why it does not say of which app the bot is. */
    refusesInfo: undefined as string | undefined,
    /** What its own ways to show an agent at work are refused with. */
    refusesStreams: undefined as string | undefined,
    refusesReactions: undefined as string | undefined,
    isPerson: false,
    /** How many people it says at once: it may be fewer than were asked for. */
    pageOfUsers: 3,
    /** Of which app the connections are. */
    socketsOf: APP,
    users: new Map([
      ["U0MIRA", user("U0MIRA", { profile: { display_name: "mira", real_name: "Mira K" } })],
      ["U0GUEST", user("U0GUEST", { is_restricted: true })],
      // As Slack says it of somebody of another company in a channel that both share.
      ["U0ROBIN", user("U0ROBIN", { team_id: "T0ELSE", is_stranger: false })],
      ["U0GRID", user("U0GRID", { team_id: "T0ELSE", enterprise_user: { id: "W1", teams: ["T0ELSE"] } })],
      ["U0HERE", user("U0HERE", { team_id: "T0ORG", enterprise_user: { id: "W2", teams: ["T0ORG", TEAM] } })],
      ["U0APP", user("U0APP", { is_bot: true })],
      [BOT, user(BOT, { is_bot: true })],
    ]),
  };
  const asked: Array<{ readonly method: string; readonly token: string; readonly form: Record<string, string> }> = [];
  const sockets: Array<OpenSocket> = [];

  const usersIn = (form: Record<string, string>) => {
    const [all, from] = [[...now.users.values()], Number(form["cursor"] ?? 0)];
    const next = from + Math.min(now.pageOfUsers, Number(form["limit"]));
    return {
      ok: true,
      members: all.slice(from, next),
      response_metadata: { next_cursor: next < all.length ? `${next}` : "" },
    };
  };
  let sentCount = 0;
  let fileCount = 0;
  /** The names of files whose bytes have come. */
  const uploaded: Array<string> = [];
  /** What Slack answers to the person themselves. */
  const answerToMira = (method: string, form: Record<string, string>) => {
    if (now.refusesPerson !== undefined || now.limits !== undefined) {
      return { ok: false, error: now.refusesPerson ?? "ratelimited" };
    }
    const channel = now.places.find(({ id }) => id === form["channel"]);
    const all = now.messages.get(form["channel"] ?? "") ?? [];
    const { ts: thread, latest, query = "", cursor } = form;
    switch (method) {
      case "auth.test":
        return {
          ok: true,
          url: "https://acme.slack.com/",
          team: now.team,
          team_id: TEAM,
          user: "mira",
          user_id: "U0MIRA",
        };
      case "users.info": {
        const found = now.users.get(form["user"] ?? "");
        return found === undefined ? { ok: false, error: "user_not_found" } : { ok: true, user: found };
      }
      case "users.list":
        return now.refusesList === undefined ? usersIn(form) : { ok: false, error: now.refusesList };
      case "conversations.open": {
        const { users: other = "" } = form;
        const opened = now.places.find((one) => one["user"] === other) ?? { id: `D${other}`, is_im: true, user: other };
        now.places = [...now.places.filter((one) => one !== opened), opened];
        return { ok: true, channel: { id: opened.id } };
      }
      case "chat.postMessage": {
        sentCount += 1;
        const ts = `1789143600.${String(sentCount * 100).padStart(6, "0")}`;
        if (now.refusesSending === undefined && channel !== undefined) {
          const { thread_ts: below, markdown_text: text } = form;
          const said = { ts, user: "U0MIRA", text, ...(below === undefined ? {} : { thread_ts: below }) };
          now.messages.set(channel.id, [...all, said]);
        }
        return now.refusesSending === undefined ? { ok: true, ts } : { ok: false, error: now.refusesSending };
      }
      case "conversations.info":
        return channel === undefined ? { ok: false, error: "channel_not_found" } : { ok: true, channel };
      case "users.conversations": {
        // One in a page, so that whoever asks goes on.
        const those = now.places.filter((one) => !("is_im" in one) && !("is_mpim" in one));
        const at = Number(cursor ?? 0);
        const next = at + 1 < those.length ? String(at + 1) : "";
        return { ok: true, channels: those.slice(at, at + 1), response_metadata: { next_cursor: next } };
      }
      case "conversations.history": {
        const firsts = all.filter((one) => !("thread_ts" in one) || "reply_count" in one).toReversed();
        const from = latest === undefined ? 0 : firsts.findIndex((one) => "ts" in one && one.ts === latest) + 1;
        return { ok: true, messages: firsts.slice(from, from + 1), has_more: from + 1 < firsts.length };
      }
      case "conversations.replies":
        return {
          ok: true,
          messages: all.filter(
            (one) => ("ts" in one && one.ts === thread) || ("thread_ts" in one && one.thread_ts === thread),
          ),
        };
      case "assistant.search.context":
        // It keeps to what it is asked for only as far as its own word goes: direct chats come too.
        return {
          ok: true,
          results: {
            messages: now.places.flatMap(({ id, name = "" }) =>
              (now.messages.get(id) ?? []).flatMap((one) =>
                "text" in one && typeof one.text === "string" && one.text.includes(query) && "ts" in one
                  ? [
                      {
                        author_name: "Somebody",
                        channel_id: id,
                        channel_name: name,
                        message_ts: one.ts,
                        content: one.text,
                      },
                    ]
                  : [],
              ),
            ),
          },
        };
      default:
        return { ok: false, error: "unknown_method" };
    }
  };

  const answerTo = (method: string, token: string, form: Record<string, string>, origin: string) => {
    if (method === "apps.connections.open") {
      return token !== APP_TOKEN
        ? { ok: false, error: token.startsWith("xoxb-") ? "not_allowed_token_type" : "invalid_auth" }
        : now.refusesApp === undefined
          ? { ok: true, url: `${origin.replace("http", "ws")}/socket` }
          : { ok: false, error: now.refusesApp };
    }
    if (token === USER_TOKEN) {
      return answerToMira(method, form);
    }
    if (token !== BOT_TOKEN || now.refusesBot !== undefined) {
      return { ok: false, error: now.refusesBot ?? "invalid_auth" };
    }
    switch (method) {
      case "auth.test":
        return {
          ok: true,
          url: "https://acme.slack.com/",
          team: now.team,
          team_id: TEAM,
          user_id: BOT,
          ...(now.isPerson ? {} : { bot_id: "B0LOFT" }),
        };
      case "bots.info":
        return now.refusesInfo === undefined
          ? { ok: true, bot: { id: form["bot"], app_id: APP, name: "Loft" } }
          : { ok: false, error: now.refusesInfo };
      case "users.info": {
        const found = now.users.get(form["user"] ?? "");
        return found === undefined ? { ok: false, error: "user_not_found" } : { ok: true, user: found };
      }
      case "users.list":
        return usersIn(form);
      case "conversations.info": {
        if (form["channel"] === "D0MIRA") {
          return { ok: true, channel: { id: "D0MIRA", is_im: true, user: "U0MIRA" } };
        }
        const found = now.places.find((one) => one.id === form["channel"]);
        return found === undefined ? { ok: false, error: "channel_not_found" } : { ok: true, channel: found };
      }
      case "conversations.history":
        return { ok: true, messages: (now.messages.get(form["channel"] ?? "") ?? []).toReversed(), has_more: false };
      case "users.conversations":
        // In two pages, as of a workspace with many.
        return form["cursor"] === undefined
          ? { ok: true, channels: [{ id: "C0TIDES", name: "tides" }], response_metadata: { next_cursor: "more" } }
          : { ok: true, channels: [{ id: "C0TEAM", name: "team" }], response_metadata: { next_cursor: "" } };
      case "chat.startStream":
        return now.refusesStreams === undefined
          ? { ok: true, channel: form["channel"], ts: "21.000100" }
          : { ok: false, error: now.refusesStreams };
      case "reactions.add":
      case "reactions.remove":
        return now.refusesReactions === undefined ? { ok: true } : { ok: false, error: now.refusesReactions };
      case "files.getUploadURLExternal":
        fileCount += 1;
        return { ok: true, upload_url: `${origin}/upload/${form["filename"]}`, file_id: `F${fileCount}` };
      default:
        return { ok: true, channel: form["channel"], ts: "20.000100" };
    }
  };

  const hear = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const socket = yield* request.upgrade;
    const reader = yield* socket.reader;
    const { write } = yield* socket.writer;
    const one: OpenSocket = {
      answers: [],
      send: (frame) => Effect.orDie(write(JsonText.of(frame))),
      close: Effect.ignore(write(new Socket.CloseEvent(1000))),
      isOpen: true,
    };
    sockets.push(one);
    // However it ends: whoever is gone has the request interrupted.
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        one.isOpen = false;
      }),
    );
    yield* one.send({ type: "hello", num_connections: 1, connection_info: { app_id: now.socketsOf } });
    yield* reader.pull.pipe(
      Effect.map((frames) => {
        for (const frame of frames) {
          one.answers.push(decodeAnswer(typeof frame === "string" ? frame : new TextDecoder().decode(frame)));
        }
      }),
      Effect.forever,
      Effect.exit,
    );
    return HttpServerResponse.empty();
  }).pipe(Effect.scoped);

  const origin: string = yield* serveHere(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { pathname } = new URL(request.url, "http://slack.test");
      if (pathname === "/socket") {
        return yield* hear;
      }
      if (pathname.startsWith("/upload/")) {
        const name = pathname.slice("/upload/".length);
        const { byteLength } = yield* Effect.orDie(request.arrayBuffer);
        // Here each file has its name in it.
        uploaded.push(...(byteLength === name.length ? [name] : []));
        return HttpServerResponse.empty();
      }
      const token = (request.headers["authorization"] ?? "").replace("Bearer ", "");
      const body = yield* Effect.exit(request.text);
      const form = Object.fromEntries(new URLSearchParams(Exit.isSuccess(body) ? body.value : ""));
      const method = pathname.replace("/api/", "");
      asked.push({ method, token, form });
      return HttpServerResponse.jsonUnsafe(answerTo(method, token, form, origin), {
        headers: {
          "x-oauth-scopes": (token === USER_TOKEN ? now.userScopes : now.scopes).join(","),
          ...(token === USER_TOKEN && now.limits !== undefined ? { "retry-after": String(now.limits) } : {}),
        },
      });
    }),
  );
  return { origin, now, asked, uploaded, sockets };
});
export type FakeSlack = Effect.Success<ReturnType<typeof startSlack>>;
