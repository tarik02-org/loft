import { makeAdded } from "@loft/plugin/Opening";
import { Requests } from "@loft/plugin/server/Requests";
import type { AnsweredRequests } from "@loft/plugin/server/Requests";
import * as ByteSource from "@loft/utils/ByteSource";
import { serveHere } from "@loft/utils/testing/serveHere";
import { afterEach, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { pictureFrom } from "../src/contract/adapting.ts";
import { CheckoutChanges } from "../src/server/CheckoutChanges.ts";
import { LARGEST } from "../src/server/pictures.ts";
import { requests } from "../src/server/requests.ts";
import {
  FORGE_ADDRESS,
  TRACKER_ADDRESS,
  adapter,
  asked,
  pictures,
  resetForge,
  trackerHost,
} from "../src/testing/fakeForge.ts";
import { makeCoding, makeCodingHost } from "./codingHost.ts";

afterEach(resetForge);

const PNG = `${FORGE_ADDRESS}/pictures/map.png`;
const answers = (address: string, body: string, headers: Record<string, string>, status = 200) =>
  pictures.set(address, () => new Response(body, { status, headers }));

/** What a page gets that asks Loft for a picture, or for a file of a checkout that has these. */
const makeAnswering = Effect.fnUntraced(function* (blobs: Partial<CheckoutChanges["Service"]> = {}) {
  const host = yield* makeCodingHost();
  const added = yield* makeAdded<AnsweredRequests>();
  yield* Layer.build(
    requests.pipe(
      Layer.provide(Layer.succeed(Requests, { add: added.add })),
      Layer.provide(Layer.mock(CheckoutChanges, blobs)),
      Layer.provide(host.layer),
    ),
  );
  const account = yield* host.account([]);
  const ask = Effect.fnUntraced(function* (path: string, query: Record<string, string>, range?: string) {
    const url = new URL(`http://loft.example/api/plugins/coding/at/${path}?${new URLSearchParams(query).toString()}`);
    const [answer] = yield* added.all;
    const request = HttpServerRequest.fromWeb(new Request(url, range === undefined ? {} : { headers: { range } }));
    const response = yield* (answer?.thing ?? Effect.die("Nobody answers")).pipe(
      Effect.provideService(HttpServerRequest.HttpServerRequest, request),
      Effect.provideService(HttpServerRequest.ParsedSearchParams, HttpServerRequest.searchParamsFromURL(url)),
    );
    return HttpServerResponse.toWeb(response);
  });
  return { account, ask };
});

const makeShown = Effect.map(
  makeAnswering(),
  ({ account, ask }) =>
    (address: string, range?: string, by: string = account.id) =>
      ask("picture", { account: by, repository: "acme/app", address }, range),
);

it.effect("gives a file as it was in a checkout, and nothing of it that runs", () =>
  Effect.gen(function* () {
    const hostile = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const read: Array<string> = [];
    const { ask } = yield* makeAnswering({
      blob: (checkout, blob) =>
        Effect.sync(() => {
          read.push(`${checkout} ${blob}`);
          return ByteSource.fromBytes(new TextEncoder().encode(hostile));
        }),
    });
    const drawing = { checkout: "boats", blob: "1ab2", path: "art/logo.svg" };
    const answer = yield* ask("blob", drawing);
    expect(yield* Effect.promise(() => answer.text())).toBe(hostile);
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      "content-type": "image/svg+xml",
      "content-disposition": "attachment; filename*=UTF-8''logo.svg",
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
    });
    const first = yield* ask("blob", drawing, "bytes=0-0");
    expect([first.status, first.headers.get("content-range")]).toEqual([206, `bytes 0-0/${hostile.length}`]);
    const page = yield* ask("blob", { ...drawing, path: "index.html" });
    expect(page.headers.get("content-type")).toBe("application/octet-stream");
    expect(new Set(read)).toEqual(new Set(["boats 1ab2"]));
    // It becomes a part of a command.
    for (const blob of ["HEAD", "1ab2; ls", "--batch"]) {
      expect((yield* ask("blob", { ...drawing, blob })).status).toBe(400);
    }
  }).pipe(Effect.scoped),
);

it.effect("gives a page a picture of the host, which only its account sees, and nothing that runs", () =>
  Effect.gen(function* () {
    const shown = yield* makeShown;
    answers(PNG, "a map", { "content-type": "image/png", "content-length": "5", "set-cookie": "a=b" });
    const drawing = `${FORGE_ADDRESS}/pictures/plan.svg`;
    answers(drawing, "<svg/>", { "content-type": "image/svg+xml" });
    const upload = `${FORGE_ADDRESS}/pictures/7a1b`;
    answers(upload, "a map", { "content-type": "image/webp" });
    const answer = yield* shown(PNG);
    expect([answer.status, yield* Effect.promise(() => answer.text())]).toEqual([200, "a map"]);
    expect(Object.fromEntries(answer.headers)).toEqual({
      "content-type": "image/png",
      "content-length": "5",
      "content-disposition": "inline; filename*=UTF-8''map.png",
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=3600",
    });
    expect((yield* shown(drawing)).headers.get("content-disposition")).toMatch(/^attachment/);
    // What it is saved as has an ending then.
    expect((yield* shown(upload)).headers.get("content-disposition")).toContain("7a1b.webp");
  }).pipe(Effect.scoped),
);

it.effect("gives any file of a change to save, as a download that no browser opens", () =>
  Effect.gen(function* () {
    const { account, ask } = yield* makeAnswering();
    const page = `${FORGE_ADDRESS}/pictures/tides.html`;
    answers(page, "<script>", { "content-type": "text/html" });
    const wanted = { account: account.id, repository: "acme/app", address: page };
    expect((yield* ask("picture", wanted)).status).toBe(404);

    const answer = yield* ask("picture", { ...wanted, saved: "true" });
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      "content-type": "application/octet-stream",
      "content-disposition": "attachment; filename*=UTF-8''tides.html",
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
    });
  }).pipe(Effect.scoped),
);

it.effect("gives pieces of a video, as browsers ask for them", () =>
  Effect.gen(function* () {
    const shown = yield* makeShown;
    const video = `${FORGE_ADDRESS}/pictures/tides.mp4`;
    pictures.set(
      video,
      (range) =>
        new Response("bc", {
          status: 206,
          headers: { "content-type": "application/octet-stream", "content-range": `${range?.replace("=", " ")}/4` },
        }),
    );
    const answer = yield* shown(video, "bytes=1-2");
    expect([answer.status, answer.headers.get("content-type")]).toEqual([206, "video/mp4"]);
    expect(answer.headers.get("content-range")).toBe("bytes 1-2/4");
  }).pipe(Effect.scoped),
);

it.effect("asks the host for nothing but its pictures, and refuses what is none or too large", () =>
  Effect.gen(function* () {
    const shown = yield* makeShown;
    const status = (address: string, by?: string) => Effect.map(shown(address, undefined, by), (one) => one.status);
    answers(PNG, "a map", { "content-type": "image/png" });
    for (const address of [
      "https://elsewhere.example/pictures/a.png",
      `${FORGE_ADDRESS}/settings`,
      "http://127.0.0.1/pictures/a.png",
      "file:///etc/passwd",
    ]) {
      expect(yield* status(address)).toBe(404);
    }
    expect(yield* status(PNG, "nobody")).toBe(404);
    expect(asked).toEqual([]);
    expect(yield* status(`${FORGE_ADDRESS}/pictures/none.png`)).toBe(404);
    answers(PNG, "<script>", { "content-type": "text/html" });
    expect(yield* status(PNG)).toBe(404);
    answers(PNG, "a map", { "content-type": "image/png", "content-length": String(LARGEST + 1) });
    expect(yield* status(PNG)).toBe(404);
  }).pipe(Effect.scoped),
);

it.effect("shows an agent a picture that a text has, and says what else there is", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("tides");
    answers(PNG, "a map", { "content-type": "image/png" });
    const drawing = `${FORGE_ADDRESS}/pictures/plan.svg`;
    answers(drawing, "<svg/>", { "content-type": "image/svg+xml" });
    const read = (address: string) => coding.use(thread, "repos__read_picture", { address });
    expect(yield* read(PNG)).toMatchObject({
      text: "map.png",
      images: [{ mimeType: "image/png", bytes: new TextEncoder().encode("a map") }],
    });
    expect(yield* read(drawing)).toMatchObject({ isError: true, text: expect.stringContaining("image/svg+xml") });
    expect(yield* read("https://elsewhere.example/a.png")).toMatchObject({ isError: true });
  }).pipe(Effect.scoped),
);

it.effect("shows an agent a picture of an issue in a tracker, which is in no repository", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("tides", adapter, trackerHost);
    const address = `${TRACKER_ADDRESS}/pictures/map.png`;
    answers(address, "a map", { "content-type": "image/png" });
    expect(yield* coding.use(thread, "repos__read_picture", { address })).toMatchObject({ text: "map.png" });
  }).pipe(Effect.scoped),
);

it.live("takes the token to the host alone, however often that leads on", () =>
  Effect.gen(function* () {
    const seen: Array<readonly [where: string, authorization: string | undefined]> = [];
    const serve = (where: string, to?: string) =>
      serveHere(
        Effect.map(HttpServerRequest.HttpServerRequest, ({ headers }) => {
          seen.push([where, headers["authorization"]]);
          return to === undefined
            ? HttpServerResponse.text("a map", { contentType: "image/png" })
            : HttpServerResponse.redirect(to);
        }),
      );
    const storage = yield* serve("storage");
    const host = yield* serve("host", yield* serve("between", storage));
    const response = yield* pictureFrom({
      http: yield* HttpClient.HttpClient,
      name: "Forge",
      token: Redacted.make("s3cret"),
      range: undefined,
      places: [HttpClientRequest.get(host)],
    });
    expect(yield* response.text).toBe("a map");
    expect(seen).toEqual([
      ["host", "Bearer s3cret"],
      ["between", undefined],
      ["storage", undefined],
    ]);
  }).pipe(Effect.scoped, Effect.provide([NodeServices.layer, FetchHttpClient.layer])),
);
