import * as JsonText from "@loft/utils/JsonText";
import { serveHere } from "@loft/utils/testing/serveHere";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

export const ACCOUNT = "7001";
export const TOKEN = `${ACCOUNT}:made-up`;
export const USERNAME = "loft_quay_bot";
export const MIRA = { id: 501, is_bot: false, first_name: "Mira", last_name: "K", username: "mira" };
export const ANNA = { id: 502, is_bot: false, first_name: "Anna" };
/** Of a chat with Mira alone, of a group, and of a forum. */
export const ALONE = { id: MIRA.id, type: "private", first_name: "Mira" };
export const FAMILY = { id: -1_001_234, type: "supergroup", title: "Family" };
export const FORUM = { id: -1_005_678, type: "supergroup", title: "Harbour", is_forum: true };

const Asked = Schema.Record(Schema.String, Schema.Unknown);
const isReply = Schema.is(Schema.Struct({ message_id: Schema.Int }));
/** Of an ordinary message. */
const isText = Schema.is(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)));
const isIds = Schema.is(Schema.Array(Schema.Int));
const isQuoting = Schema.is(Schema.Struct({ quote: Schema.String }));
const decodeAsked = Schema.decodeUnknownSync(Asked);
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const TIME = 1_798_000_000;
/** A message as Telegram tells a bot of it. */
export const messageOf = (id: number, text: string, more: object = {}) => ({
  message: { message_id: id, date: TIME + id, chat: ALONE, from: MIRA, text, ...more },
});
/** Where in a text a word is, as a mention of the bot is said to be. */
export const mentionIn = (text: string) => ({
  entities: [{ type: "mention", offset: text.indexOf(`@${USERNAME}`), length: USERNAME.length + 1 }],
});
/** Somebody has pressed the button to stop. */
export const stopOf = (chat: object) => ({ stopped_message_generation: { chat, draft_id: 1 } });
export const joinedOf = (chat: object, status = "member") => ({
  my_chat_member: { chat, from: ANNA, date: TIME, old_chat_member: { status: "left" }, new_chat_member: { status } },
});

const refusal = (code: number, description: string) =>
  HttpServerResponse.jsonUnsafe({ ok: false, error_code: code, description }, { status: code });
const result = (value: unknown) => HttpServerResponse.jsonUnsafe({ ok: true, result: value });

/** A group that is no supergroup yet, and what Telegram says as it becomes one, by either ID. */
export const CREW = { id: -4321, type: "group", title: "Crew" };
export const CREW_NOW = { id: -1_003_000_004_321, type: "supergroup", title: "Crew" };
export const becomingSupergroup = (id: number) => [
  { message: { message_id: id, date: TIME + id, chat: CREW, from: ANNA, migrate_to_chat_id: CREW_NOW.id } },
  { message: { message_id: 1, date: TIME + id, chat: CREW_NOW, from: ANNA, migrate_from_chat_id: CREW.id } },
];
/** Of a form: JSON where it is that, and of a file its name. */
const fieldsOf = (request: HttpServerRequest.HttpServerRequest) =>
  request.multipartStream.pipe(
    Stream.runFoldEffect(
      (): typeof Asked.Type => ({}),
      (all, part) =>
        part._tag === "Field"
          ? Effect.succeed({ ...all, [part.key]: /^[[{]/.test(part.value) ? decodeJson(part.value) : part.value })
          : Effect.as(Stream.runDrain(part.content), { ...all, [part.key]: part.name }),
    ),
    Effect.orDie,
  );

/** Telegram with one bot, on this machine. Nothing here is of the real one. */
export const startTelegram = Effect.fnUntraced(function* () {
  const now = {
    token: TOKEN,
    username: USERNAME,
    hearsMentions: true,
    webhook: "",
    /** What `getUpdates` refuses with. */
    refuses: undefined as number | undefined,
    /** Whether it says that drafts come too often. */
    isFlooded: false,
    /** Messages that were deleted, to which nothing can be a reply. */
    deleted: new Set<number>(),
    /** Messages that may not be forwarded. */
    guarded: new Set<number>(),
    /** Groups that have another ID by now, by the one that they had. */
    moved: new Map<number, number>(),
    /** Whether pictures are such as it shows. */
    takesPhotos: true,
    /** Without it, it breaks over each file, and does not say whether that is there. */
    takesFiles: true,
    /** What stands in all messages that are answered. */
    quotable: "",
  };
  const asked: Array<{ readonly method: string; readonly params: typeof Asked.Type }> = [];
  let updates: ReadonlyArray<{ readonly update_id: number }> = [];
  let lastUpdate = 100;
  let isHeld = false;
  let lastMessage = 9000;
  const news = yield* Queue.sliding<void>(1);
  /** It closes, and keeps nobody waiting. */
  const over = yield* Deferred.make<void>();

  /** Nobody gets anything there any more. Whoever only looks at such a group itself hears nothing of that. */
  const newId = (method: string, params: typeof Asked.Type) =>
    method === "getChat" ? undefined : now.moved.get(Number(params["chat_id"] ?? 0));
  const answerTo = Effect.fnUntraced(function* (method: string, params: typeof Asked.Type) {
    const to = newId(method, params);
    if (to !== undefined) {
      return HttpServerResponse.jsonUnsafe(
        {
          ok: false,
          error_code: 400,
          description: "Bad Request: group chat was upgraded to a supergroup chat",
          parameters: { migrate_to_chat_id: to },
        },
        { status: 400 },
      );
    }
    switch (method) {
      case "getMe":
        return result({
          id: Number(ACCOUNT),
          is_bot: true,
          first_name: "Quay",
          username: now.username,
          can_read_all_group_messages: now.hearsMentions,
        });
      case "getWebhookInfo":
        return result({ url: now.webhook });
      case "getUpdates": {
        if (now.refuses !== undefined || now.webhook !== "") {
          return refusal(now.refuses ?? 409, "Conflict: terminated by other getUpdates request");
        }
        const from = Number(params["offset"] ?? 0);
        // Whoever asks for later ones has these.
        updates = updates.filter(({ update_id: id }) => id >= from);
        if (updates.length === 0 && Number(params["timeout"]) > 0) {
          isHeld = true;
          yield* Effect.raceFirst(Queue.take(news), Deferred.await(over)).pipe(Effect.timeoutOption("2 seconds"));
          isHeld = false;
        }
        return result(updates);
      }
      case "getChat":
        return result([ALONE, FAMILY, FORUM].find(({ id }) => id === params["chat_id"]) ?? { id: 0, type: "group" });
      case "getChatMemberCount":
        return result(3);
      case "sendMessage":
      case "sendRichMessage": {
        if (method === "sendMessage" && !isText(params["text"])) {
          return refusal(400, "Bad Request: message is too long");
        }
        const target = isReply(params["reply_parameters"]) ? params["reply_parameters"].message_id : 0;
        if (now.deleted.has(target)) {
          return refusal(400, "Bad Request: message to be replied not found");
        }
        const quote = isQuoting(params["reply_parameters"]) ? params["reply_parameters"].quote : undefined;
        if (quote !== undefined && !now.quotable.includes(quote)) {
          return refusal(400, "Bad Request: QUOTE_TEXT_INVALID");
        }
        lastMessage += 1;
        return result({ message_id: lastMessage, date: TIME + lastMessage, chat: { id: params["chat_id"] } });
      }
      case "sendPhoto":
      case "sendDocument":
      case "sendMediaGroup": {
        if (!now.takesFiles) {
          return refusal(500, "Internal Server Error");
        }
        const { media } = params;
        const all = Array.isArray(media) ? media : [params];
        if (!now.takesPhotos && method === "sendPhoto") {
          return refusal(400, "Bad Request: PHOTO_INVALID_DIMENSIONS");
        }
        const sent = all.map(() => {
          lastMessage += 1;
          return { message_id: lastMessage, date: TIME + lastMessage, chat: { id: Number(params["chat_id"]) } };
        });
        return result(Array.isArray(media) ? sent : sent[0]);
      }
      case "forwardMessages": {
        const ids = isIds(params["message_ids"]) ? params["message_ids"] : [];
        return result(
          ids
            .filter((id) => !now.guarded.has(id))
            .map(() => {
              lastMessage += 1;
              return { message_id: lastMessage };
            }),
        );
      }
      case "setMessageReaction":
        return JsonText.of(params["reaction"]).includes("🧭")
          ? refusal(400, "Bad Request: REACTION_INVALID")
          : result(true);
      case "sendMessageDraft":
      case "sendRichMessageDraft":
        if (now.isFlooded) {
          return HttpServerResponse.jsonUnsafe(
            { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 1 } },
            { status: 429 },
          );
        }
        // Only a chat with one person has them, and every one has a number of its own.
        return Number(params["chat_id"]) > 0 && Number(params["draft_id"]) !== 0
          ? result(true)
          : refusal(400, "Bad Request: PEER_ID_INVALID");
      default:
        return result(true);
    }
  });

  const origin: string = yield* serveHere(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { pathname } = new URL(request.url, "http://telegram.test");
      const [, token = "", method = ""] = /^\/bot([^/]+)\/(\w+)$/.exec(pathname) ?? [];
      const params = (request.headers["content-type"] ?? "").startsWith("multipart/")
        ? yield* fieldsOf(request)
        : yield* Effect.match(request.json, { onSuccess: (body) => decodeAsked(body), onFailure: () => ({}) });
      asked.push({ method, params });
      return token === now.token ? yield* answerTo(method, params) : refusal(401, "Unauthorized");
    }),
  );
  yield* Effect.addFinalizer(() => Deferred.succeed(over, undefined));
  return {
    origin,
    now,
    asked,
    /** What was asked of one kind. */
    askedFor: (wanted: string) => asked.flatMap(({ method, params }) => (method === wanted ? [params] : [])),
    /** Something happens that the bot is told of. */
    happens: (...all: ReadonlyArray<object>) =>
      Effect.suspend(() => {
        for (const update of all) {
          lastUpdate += 1;
          updates = [...updates, { ...update, update_id: lastUpdate }];
        }
        return Effect.asVoid(Queue.offer(news, undefined));
      }),
    /** As if nothing had happened. */
    forgetAll: Effect.sync(() => {
      updates = [];
    }),
    /** Whether somebody waits for the next thing that happens. */
    isHeld: Effect.sync(() => isHeld),
    /** What nobody has confirmed yet. */
    waiting: Effect.sync(() => updates.length),
  };
});
export type FakeTelegram = Effect.Success<ReturnType<typeof startTelegram>>;
