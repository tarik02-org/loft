import * as UrlPath from "@loft/utils/UrlPath";
import type { ChatAdapter } from "effect/chat/ChatAdapter";
import type { ChatThread } from "effect/chat/ChatThread";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

const SENDS = "/sendRichMessage";
const DRAFTS = "sendRichMessageDraft";

export interface Draft {
  /** With the same one, Telegram has the text grow in its place. */
  readonly draft_id: number;
  readonly can_stop: boolean;
}
const Current = Context.Reference<Draft>("telegram/Draft", {
  defaultValue: () => ({ draft_id: 1, can_stop: false }),
});

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));

/**
 * The library knows no drafts. What it writes as a message goes out as one here, so that Markdown is in a draft what it is
 * in the message that comes after it.
 */
export const draftsOnly = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(
    HttpClient.HttpClient,
    HttpClient.mapRequestEffect((request) =>
      Effect.gen(function* () {
        const { body, url } = request;
        if (!url.endsWith(SENDS) || body._tag !== "Uint8Array") {
          return request;
        }
        const message = yield* Effect.orDie(decode(new TextDecoder().decode(body.body)));
        return request.pipe(
          HttpClientRequest.setUrl(UrlPath.make`${UrlPath.raw(url.slice(0, -SENDS.length))}/${DRAFTS}`),
          HttpClientRequest.bodyJsonUnsafe({ ...message, ...(yield* Current) }),
        );
      }),
    ),
  ),
);

/** Shows a text as a draft. Telegram answers without an ID, as a draft has none, and the library misses that. */
export const draft = (adapter: ChatAdapter, thread: ChatThread, markdown: string, as: Draft) =>
  adapter.post(thread, { markdown }).pipe(
    Effect.asVoid,
    Effect.catchTag("ChatError", (error) =>
      error.reason.detail === "missing_message_id" ? Effect.void : Effect.fail(error),
    ),
    Effect.provideService(Current, as),
  );
