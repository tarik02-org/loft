import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { makerAt } from "./builds.ts";

const registry = "https://registry.example/npm/";

const newest = (time: Readonly<Record<string, string>>) =>
  makerAt(Effect.succeed(registry)).newest.pipe(
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.make((request, { href }) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            href === `${registry}@anthropic-ai%2fclaude-code`
              ? Response.json({ "dist-tags": { latest: "2.2.0" }, time })
              : new Response(null, { status: 404 }),
          ),
        ),
      ),
    ),
  );

it.effect("takes the publication time of npm's latest tag, not when the package last changed", () =>
  Effect.gen(function* () {
    const modified = "2026-12-03T13:00:00.000Z";
    const publishedAt = "2026-12-01T12:00:00.000Z";
    expect(yield* newest({ modified, "2.2.0": publishedAt, "2.3.0-beta.1": modified })).toMatchObject({
      tag: "2.2.0",
      release: { publishedAt },
    });
    expect(yield* newest({ modified })).toBe("2.2.0");
  }),
);
