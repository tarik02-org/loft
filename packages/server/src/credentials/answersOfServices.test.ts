import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { askForTokens } from "./tokenEndpoint.ts";
import { loginOf } from "./whoIs.ts";

const HERE = "https://octo.example";
const json = (body: unknown, status = 200) => Response.json(body, { status });

const answering = <A, E>(
  effect: Effect.Effect<A, E, HttpClient.HttpClient>,
  answers: Readonly<Record<string, Response>>,
) =>
  Effect.provideService(
    effect,
    HttpClient.HttpClient,
    HttpClient.make((request, { pathname }) =>
      Effect.succeed(HttpClientResponse.fromWeb(request, answers[pathname] ?? json({}, 500))),
    ),
  );

/** Whom a service with one place to ask says that it is, or why it did not say. */
const saidBy = (first: Response, otherwise?: Response) =>
  loginOf(
    {
      _tag: "Token",
      id: "token",
      name: "Token",
      hint: "",
      who: { at: "/me", field: "login", ...(otherwise && { otherwise: { at: "/app", field: "name" } }) },
    },
    HERE,
    { _tag: "Secret", value: Redacted.make("a-token") },
  ).pipe(
    Effect.catchTags({
      NotTaken: () => Effect.succeed("NotTaken"),
      ServiceAway: ({ message }) => Effect.succeed(message),
    }),
    (asked) => answering(asked, { "/me": first, ...(otherwise && { "/app": otherwise }) }),
  );

it.effect("tells a token that is not taken from one that may not ask who it is, and both from another service", () =>
  Effect.gen(function* () {
    const ann = { login: "ann" };
    expect(yield* saidBy(json(ann))).toBe("ann");
    expect(yield* saidBy(json(ann, 401))).toBe("NotTaken");
    expect(yield* saidBy(json(ann, 403))).toBeNull();
    expect(yield* saidBy(json(ann, 404), json({ name: "ann's app" }))).toBe("ann's app");
    expect(yield* saidBy(new Response("<html>"))).toBe("octo.example isn't the expected service. Check the address");
    for (const status of [302, 404, 500]) {
      expect(yield* saidBy(json(ann, status))).toBe(`octo.example answered with HTTP ${status}. Check the address`);
    }
  }),
);

const none = (status: number) => `octo.example answered with HTTP ${status}, and no token`;
const tokensFrom = (answer: Response) =>
  askForTokens({
    tokenUrl: `${HERE}/token`,
    client: { id: "loft", secret: null },
    secretIn: "post",
    grant: { grant_type: "refresh_token", refresh_token: "refresh-0" },
  }).pipe(
    Effect.map(({ accessToken }) => Redacted.value(accessToken)),
    Effect.catchTags({
      TokenRefused: ({ reason }) => Effect.succeed(reason),
      ServiceAway: ({ message }) => Effect.succeed(message),
    }),
    (asked) => answering(asked, { "/token": answer }),
  );

it.effect("takes a refusal for one with any status but that of a service which is not well", () =>
  Effect.gen(function* () {
    const over = { error: "invalid_grant" };
    const token = { access_token: "access-1" };
    expect(yield* tokensFrom(json(token, 201))).toBe("access-1");
    expect(yield* tokensFrom(json({ ...token, ...over }))).toBe("Grant");
    expect(yield* tokensFrom(json(over, 302))).toBe("Grant");
    expect(yield* tokensFrom(json(over, 400))).toBe("Grant");
    expect(yield* tokensFrom(json(over, 503))).toBe(none(503));
    for (const status of [302, 400, 500]) {
      expect(yield* tokensFrom(json(token, status))).toBe(none(status));
    }
    expect(yield* tokensFrom(json({}))).toBe(none(200));
  }),
);
