import { NotMade } from "@loft/plugin/server/Generators";
import type { ImageShape, MadeImage, WantedImage } from "@loft/plugin/server/Generators";
import { openedHeaders } from "@loft/plugin/server/Models";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { identity } from "effect/Function";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** What each model of OpenAI has. */
const SIZES: Readonly<Record<ImageShape, string>> = {
  square: "1024x1024",
  landscape: "1536x1024",
  portrait: "1024x1536",
};
/** A ChatGPT plan behind a gateway goes by the prompt alone, and leaves the size aside. */
const IN_WORDS: Readonly<Record<ImageShape, string>> = {
  square: "Square format: as wide as it is tall.",
  landscape: "Landscape format: wider than tall.",
  portrait: "Portrait format: taller than wide.",
};
const LONGEST_REFUSAL = 500;

const decodeImage = Schema.decodeUnknownEffect(
  Schema.Struct({
    data: Schema.NonEmptyArray(
      Schema.Struct({
        b64_json: Schema.optionalKey(Schema.NullOr(Schema.String)),
        url: Schema.optionalKey(Schema.NullOr(Schema.String)),
      }),
    ),
  }),
);
// Read apart from the image: that is paid for, and is not to be lost for what is said beside it.
const readModel = Schema.decodeUnknownOption(Schema.Struct({ model: Schema.String }));
const readQuality = Schema.decodeUnknownOption(Schema.Struct({ quality: Schema.String }));
const readUsage = Schema.decodeUnknownOption(
  Schema.Struct({ usage: Schema.Struct({ input_tokens: Schema.Finite, output_tokens: Schema.Finite }) }),
);
const readRefusal = Schema.decodeUnknownOption(
  Schema.Struct({ error: Schema.Union([Schema.String, Schema.Struct({ message: Schema.String })]) }),
);

const requestFor = ({ provider, model, prompt, references, shape, quality }: WantedImage) => {
  const said = {
    model: model.id,
    prompt: shape === undefined ? prompt : `${prompt}\n\n${IN_WORDS[shape]}`,
    ...(shape === undefined ? {} : { size: SIZES[shape] }),
    ...(quality === undefined ? {} : { quality }),
  };
  const signedIn = (request: HttpClientRequest.HttpClientRequest) =>
    request.pipe(
      provider.key === null ? identity : HttpClientRequest.bearerToken(provider.key),
      HttpClientRequest.setHeaders(openedHeaders(provider)),
    );
  if (references.length === 0) {
    return HttpClientRequest.post(`${model.baseUrl}/images/generations`).pipe(
      signedIn,
      HttpClientRequest.bodyJsonUnsafe(said),
    );
  }
  const form = new FormData();
  for (const [name, value] of Object.entries(said)) {
    form.append(name, value);
  }
  for (const { name, mimeType, bytes } of references) {
    form.append("image[]", new Blob([new Uint8Array(bytes)], { type: mimeType }), name);
  }
  return HttpClientRequest.post(`${model.baseUrl}/images/edits`).pipe(signedIn, HttpClientRequest.bodyFormData(form));
};

const refusal = Effect.fnUntraced(function* (provider: string, response: HttpClientResponse.HttpClientResponse) {
  const said = Option.getOrUndefined(readRefusal(yield* Effect.orElseSucceed(response.json, () => undefined)))?.error;
  const words = typeof said === "string" ? said : said?.message;
  const why = words === undefined ? "" : `: ${Excerpt.start(Excerpt.line(words), LONGEST_REFUSAL)}`;
  return yield* new NotMade({ detail: `${provider} refused it with status ${response.status}${why}` });
});

/** Asks for one image as OpenAI's Images API has it, which many gateways have too. */
export const makeAsking = Effect.fn("makeAsking")(function* () {
  const http = yield* HttpClient.HttpClient;

  return Effect.fn("openai-images.make")(function* (wanted: WantedImage): Effect.fn.Return<MadeImage, NotMade> {
    const { name } = wanted.provider;
    const lost = () =>
      new NotMade({ detail: `The connection to ${name} broke before the image came. It may count it all the same` });
    const strange = () => new NotMade({ detail: `What ${name} answered has no image in it` });

    const response = yield* http.execute(requestFor(wanted)).pipe(
      // It could take the key somewhere else.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.catchTag("HttpClientError", lost),
    );
    const answer = yield* HttpClientResponse.matchStatus(response, {
      200: ({ json }) => Effect.catchTag(json, "HttpClientError", lost),
      orElse: (refused) => refusal(name, refused),
    });
    const {
      data: [{ b64_json: inside, url }],
    } = yield* Effect.catchTag(decodeImage(answer), "SchemaError", strange);
    const bytes =
      typeof inside === "string"
        ? yield* Effect.catchTag(Effect.fromResult(Base64.decode(inside)), "EncodingError", strange)
        : typeof url === "string"
          ? yield* http.get(url).pipe(
              Effect.flatMap((found) => found.arrayBuffer),
              Effect.map((buffer) => new Uint8Array(buffer)),
              Effect.catchTag("HttpClientError", lost),
            )
          : yield* strange();
    const usage = Option.getOrUndefined(readUsage(answer))?.usage;
    return {
      bytes,
      ...Option.getOrElse(readModel(answer), () => ({})),
      ...Option.getOrElse(readQuality(answer), () => ({})),
      ...(usage === undefined ? {} : { used: { input: usage.input_tokens, output: usage.output_tokens } }),
    };
  });
});
