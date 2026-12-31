import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

const SENDS = "/sendRichMessage";
/** What Telegram takes. */
const LONGEST = 1024;

/** Words of the message that a write answers. */
export const Quote = Context.Reference<string | undefined>("telegram/Quote", { defaultValue: () => undefined });

const Answering = Schema.Struct({
  reply_parameters: Schema.StructWithRest(Schema.Struct({}), [Schema.Record(Schema.String, Schema.Json)]),
});
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.StructWithRest(Answering, [Schema.Record(Schema.String, Schema.Json)])),
);

/** The library knows no quotations, so they are put into what it sends as an answer to a message. */
export const withQuotes = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(
    HttpClient.HttpClient,
    HttpClient.mapRequestEffect((request) =>
      Effect.gen(function* () {
        const { body, url } = request;
        const quote = yield* Quote;
        if (quote === undefined || quote.length > LONGEST || !url.endsWith(SENDS) || body._tag !== "Uint8Array") {
          return request;
        }
        return Option.match(decode(new TextDecoder().decode(body.body)), {
          onNone: () => request,
          onSome: (message) =>
            HttpClientRequest.bodyJsonUnsafe(request, {
              ...message,
              reply_parameters: { ...message.reply_parameters, quote },
            }),
        });
      }),
    ),
  ),
);
