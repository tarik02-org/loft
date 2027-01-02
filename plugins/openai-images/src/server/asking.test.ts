import { IMAGE, KEY, serveModelApis } from "@loft/engine/testing/modelApis";
import type { WantedImage } from "@loft/plugin/server/Generators";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import { expect, it } from "@effect/vitest";

import { makeAsking } from "./asking.ts";

const NOTHING_KNOWN = {
  window: null,
  longestInput: null,
  longestAnswer: null,
  efforts: null,
  takes: null,
  makes: null,
  price: null,
};

/** A gateway, and what is made there of a wish. */
const gateway = Effect.gen(function* () {
  const apis = yield* serveModelApis;
  const make = yield* makeAsking();
  return {
    apis,
    make: (wanted: Partial<WantedImage> = {}) =>
      make({
        provider: { name: "gateway", key: Redacted.make(KEY), headers: { "x-team": Redacted.make("pier") } },
        model: {
          ...NOTHING_KNOWN,
          id: "gpt-image-2",
          name: "GPT Image 2",
          protocol: "openai-images",
          baseUrl: `${apis.url}/v1`,
        },
        prompt: "A fox",
        references: [],
        ...wanted,
      }),
  };
}).pipe(Effect.provide(FetchHttpClient.layer));

const bytesOf = (made: { readonly bytes: Uint8Array }) => Base64.encode(made.bytes);

it.live("asks for no more than was wished, and says who made it", () =>
  Effect.gen(function* () {
    const { apis, make } = yield* gateway;
    const made = yield* make();
    expect(bytesOf(made)).toBe(IMAGE);
    expect(made).toMatchObject({ model: "gpt-image-stand-in", quality: "low", used: { input: 24, output: 343 } });
    expect(apis.asked.map(({ body }) => body)).toEqual([{ model: "gpt-image-2", prompt: "A fox" }]);
    expect(apis.asked[0]?.headers).toMatchObject({ "x-team": "pier" });
  }),
);

it.live("says the shape in the prompt too, as some go by that alone", () =>
  Effect.gen(function* () {
    const { apis, make } = yield* gateway;
    yield* make({ shape: "portrait", quality: "high" });
    expect(apis.asked[0]?.body).toMatchObject({ size: "1024x1536", quality: "high" });
    expect(apis.asked[0]?.text).toMatch(/^A fox\n\nPortrait format/);
  }),
);

const picture = (name: string) => ({ name, mimeType: "image/png" as const, bytes: new Uint8Array([1, 2]) });

it.live("sends pictures to go by with the wish, in their order", () =>
  Effect.gen(function* () {
    const { apis, make } = yield* gateway;
    yield* make({ references: [picture("fox.png"), picture("hill.png")] });
    expect(apis.asked[0]?.body).toEqual({ model: "gpt-image-2", prompt: "A fox", image: ["fox.png", "hill.png"] });
  }),
);

it.live("keeps the image where what is said beside it is strange", () =>
  Effect.gen(function* () {
    const { apis, make } = yield* gateway;
    apis.imageAnswer = { data: [{ b64_json: IMAGE }], model: null, quality: 3, usage: "much" };
    expect(Object.keys(yield* make())).toEqual(["bytes"]);
  }),
);

it.live("asks once, whatever comes of it, and says what the provider had against it", () =>
  Effect.gen(function* () {
    const { apis, make } = yield* gateway;
    apis.failing.push({ status: 500, body: "<html>" }, { status: 400, body: '{"error":{"message":"Not a\\nfox"}}' });
    expect((yield* Effect.flip(make())).detail).toBe("gateway refused it with status 500");
    expect((yield* Effect.flip(make())).detail).toBe("gateway refused it with status 400: Not a fox");
    apis.imageAnswer = { data: [] };
    expect((yield* Effect.flip(make())).detail).toBe("What gateway answered has no image in it");
    expect(apis.asked).toHaveLength(3);
  }),
);

it.live("does not take the key to where it is sent on to", () =>
  Effect.gen(function* () {
    const { apis, make } = yield* gateway;
    const other = yield* serveModelApis;
    apis.answerHeaders = { location: `${other.url}/v1/images/generations` };
    apis.failing.push({ status: 307, body: "" });
    expect((yield* Effect.flip(make())).detail).toBe("gateway refused it with status 307");
    expect(other.asked).toEqual([]);
  }),
);
