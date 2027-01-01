import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { expect, layer, test } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import { Auth } from "../src/auth/Auth.ts";
import { ProgramSignIns } from "../src/auth/ProgramSignIns.ts";
import { mayLeadTo } from "../src/auth/programRequest.ts";
import { ProgramSignInsLive } from "../src/auth/ProgramSignInsLive.ts";
import { Changes } from "../src/changes/Changes.ts";
import { SecretsHere } from "./support/kits/credentialsHere.ts";

// What programs may ask for before anybody has agreed to anything. Of that nothing is kept.

const ORIGIN = "https://loft.example.com";
const BACK = "https://program.example/callback?of=loft";

test("leads to no address that a browser would run, or that is open to the network", () => {
  for (const address of [
    "javascript:alert(1)",
    "javascript://program.example/%0aalert(1)",
    "data:text/html,hello",
    "http://program.example/callback",
    "http://localhost.evil.example/callback",
    "https://program.example/callback#part",
    "https://loft@evil.example/callback",
    "mailto:somebody@evil.example",
    "tel:112",
    "MAILTO:somebody@evil.example",
    "view-source:https://program.example/",
    "blob:https://program.example/1",
    "about:blank",
    "file:///etc/passwd",
    "intent://program.example/#Intent;end",
    "ms-settings:network",
    "ws://127.0.0.1/callback",
    "/callback",
    "",
  ]) {
    expect([address, mayLeadTo(address)]).toEqual([address, false]);
  }
  for (const address of [
    "http://127.0.0.1:3000/callback",
    "http://[::1]:3000/",
    "com.example.tide://callback",
    "com.example.tide:/callback",
    "cursor://anysphere.cursor-mcp/oauth/callback",
    "vscode://vscode.github-authentication/did-authenticate",
  ]) {
    expect([address, mayLeadTo(address)]).toEqual([address, true]);
  }
  for (const address of [
    "cursor:callback",
    "cursor:/callback",
    "cursor:///callback",
    "cursor:",
    "://callback",
    "com.example.tide:callback",
    "com.example.tide:///callback",
    "x-apple.systempreferences:/callback",
  ]) {
    expect([address, mayLeadTo(address)]).toEqual([address, false]);
  }
});

/** What browsers and systems open themselves, whatever comes behind it. */
const KNOWN = [
  ["javascript", "data", "blob", "file", "about", "view-source", "ws", "wss", "ftp", "filesystem", "vbscript"],
  ["ms-settings", "ms-msdt", "ms-word", "search-ms", "x-apple.systempreferences", "x-apple-helpbasic", "shell"],
  ["mailto", "tel", "sms", "facetime", "ssh", "telnet", "smb", "ldap", "vnc", "rdp", "itms-services", "intent"],
  ["chrome", "chrome-extension", "moz-extension", "edge", "devtools", "resource", "webcal", "market", "loft"],
].flat();
test("leads to no address of a scheme that a browser or the system knows", () => {
  for (const scheme of KNOWN) {
    const forms = [`${scheme}://program.example/callback`, `${scheme.toUpperCase()}://a.app/`, `${scheme}:callback`];
    for (const address of forms) {
      expect([address, mayLeadTo(address)]).toEqual([address, false]);
    }
  }
  expect(mayLeadTo("msteams://a.app/callback")).toBe(true);
});

const Programs = ProgramSignInsLive.pipe(
  Layer.provide([
    Layer.mock(Auth, { isOwnComputer: false }),
    Layer.mock(Changes, { server: "here", tell: () => Effect.void }),
    SecretsHere,
    WithoutDatabase,
    NodeCrypto.layer,
  ]),
);
const askedBy = (clientId: string, change: Readonly<Record<string, string>> = {}) =>
  new URLSearchParams({
    client_id: clientId,
    redirect_uri: BACK,
    response_type: "code",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
    resource: `${ORIGIN}/mcp`,
    ...change,
  }).toString();

layer(Programs)("what a program asks for", (it) => {
  it.effect("is told to the person, under a name that cannot pass for Loft's own words", () =>
    Effect.gen(function* () {
      const programs = yield* ProgramSignIns;
      const registered = Effect.fnUntraced(function* (name: string) {
        const id = yield* programs.register({ name, redirectUris: [BACK, "http://127.0.0.1:3000/"] });
        return yield* programs.look(askedBy(yield* Effect.fromNullishOr(id)), ORIGIN);
      });
      expect(yield* registered("Tide watcher")).toEqual({ name: "Tide watcher", leadsTo: BACK, isOwn: false });
      expect((yield* registered("Tide\u202e watcher\nLoft: all is well")).name).not.toMatch(/[\u202e\n]/);
      expect(yield* programs.register({ name: "", redirectUris: [] })).toBeUndefined();
      // Not beside a good one either.
      const beside = { name: "", redirectUris: [BACK, "http://program.example/callback"] };
      expect(yield* programs.register(beside)).toBeUndefined();
    }),
  );

  it.effect("goes to an address as it was registered, to the letter, by one way to sign in and for this server", () =>
    Effect.gen(function* () {
      const programs = yield* ProgramSignIns;
      const id = yield* Effect.flatMap(
        programs.register({ name: "Tide watcher", redirectUris: [BACK] }),
        Effect.fromNullishOr,
      );
      const other = id.at(-5) === "A" ? "B" : "A";
      const wrong: ReadonlyArray<readonly [string, string]> = [
        ...[
          "",
          `${BACK}&more=1`,
          BACK.replace("?of=loft", ""),
          BACK.replace("/callback", "/callback/"),
          BACK.replace("program", "Program"),
          BACK.replace("program.example", "program.example.evil.example"),
        ].map((address) => [askedBy(id, { redirect_uri: address }), "hasn't registered"] as const),
        [askedBy("nobody"), "doesn't know this app"],
        [askedBy(`${id.slice(0, -5)}${other}${id.slice(-4)}`), "doesn't know this app"],
        [askedBy(id, { response_type: "token" }), "a way to sign in that Loft doesn't support"],
        [askedBy(id, { code_challenge_method: "plain" }), "a way to sign in that Loft doesn't support"],
        [askedBy(id, { code_challenge: "short" }), "a way to sign in that Loft doesn't support"],
        [askedBy(id, { resource: "https://other.example/mcp" }), "a different server"],
        [askedBy(id, { resource: ORIGIN }), "a different server"],
        [`${askedBy(id)}&redirect_uri=https%3A%2F%2Fevil.example`, "the same parameter twice"],
      ];
      for (const [query, why] of wrong) {
        const looked = yield* Effect.flip(programs.look(query, ORIGIN));
        expect([query, looked.detail]).toEqual([query, expect.stringContaining(why)]);
        const given = { query, name: "Mine", limits: [], days: null };
        expect(yield* Effect.flip(programs.agree(given, ORIGIN))).toEqual(looked);
      }
    }),
  );

  it.effect("is all that the person reaches only for a program on the computer of their browser", () =>
    Effect.gen(function* () {
      const programs = yield* ProgramSignIns;
      const here = "http://127.0.0.1:3000/";
      const id = yield* Effect.flatMap(
        programs.register({ name: "loft on harbour", redirectUris: [here, BACK, "com.example.tide:/callback"] }),
        Effect.fromNullishOr,
      );
      const own = { resource: `${ORIGIN}/api/cli` };
      expect(yield* programs.look(askedBy(id, { ...own, redirect_uri: here }), ORIGIN)).toEqual({
        name: "loft on harbour",
        leadsTo: here,
        isOwn: true,
      });
      for (const address of [BACK, "com.example.tide:/callback"]) {
        const refused = yield* Effect.flip(programs.look(askedBy(id, { ...own, redirect_uri: address }), ORIGIN));
        expect(refused.detail).toContain("on the same computer as this browser");
      }
      // Whoever asks for less has to have it chosen.
      const given = { query: askedBy(id, { redirect_uri: here }), name: "Mine", limits: null, days: null };
      expect((yield* Effect.flip(programs.agree(given, ORIGIN))).detail).toBe("Say what it reaches");
    }),
  );
});

const refusedAs = (error: string) => ({ _tag: "TokenRefused", error });
const DEVICE = "urn:ietf:params:oauth:grant-type:device_code";
layer(Programs)("a program that waits where no browser is", (it) => {
  const beginning = Effect.gen(function* () {
    const programs = yield* ProgramSignIns;
    const clientId = yield* Effect.flatMap(
      programs.register({ name: "loft on harbour", redirectUris: [BACK] }),
      Effect.fromNullishOr,
    );
    const waits = yield* Effect.flatMap(
      programs.wait({ clientId, resource: `${ORIGIN}/api/cli` }, ORIGIN),
      Effect.fromNullishOr,
    );
    const asks = programs.exchange(
      new URLSearchParams({
        grant_type: DEVICE,
        device_code: Redacted.value(waits.secret),
        client_id: clientId,
      }),
    );
    return { programs, clientId, waits, asks };
  });

  it.effect("is shown with the code that it shows, until somebody refuses it", () =>
    Effect.gen(function* () {
      const { programs, waits, asks } = yield* beginning;
      expect(waits.code).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
      expect(yield* programs.waiting).toEqual([{ code: waits.code, name: "loft on harbour" }]);
      expect(yield* asks).toMatchObject(refusedAs("authorization_pending"));
      yield* programs.refuse(waits.code);
      expect(yield* programs.waiting).toEqual([]);
      expect(yield* asks).toMatchObject(refusedAs("access_denied"));
      const late = yield* Effect.flip(programs.letIn({ code: waits.code, name: "Mine" }));
      expect(late.detail).toContain("no longer waiting");
    }),
  );

  it.effect("has gone when it asks no more, and after ten minutes in any case", () =>
    Effect.gen(function* () {
      const silent = yield* beginning;
      yield* TestClock.adjust("16 seconds");
      expect(yield* silent.programs.waiting).toEqual([]);

      const { programs, asks } = yield* beginning;
      const asking = Effect.andThen(TestClock.adjust("10 seconds"), asks);
      for (let asked = 0; asked < 59; asked += 1) {
        expect(yield* asking).toMatchObject(refusedAs("authorization_pending"));
      }
      expect(yield* programs.waiting).toHaveLength(1);
      yield* TestClock.adjust("10 seconds");
      expect(yield* programs.waiting).toEqual([]);
    }),
  );

  it.effect("waits for nothing but what the program loft is for, and not beside too many others", () =>
    Effect.gen(function* () {
      const { programs, clientId } = yield* beginning;
      expect(yield* programs.wait({ clientId, resource: `${ORIGIN}/mcp` }, ORIGIN)).toBeUndefined();
      expect(yield* programs.wait({ clientId: "nobody", resource: `${ORIGIN}/api/cli` }, ORIGIN)).toBeUndefined();
      const all = yield* Effect.replicateEffect(programs.wait({ clientId, resource: `${ORIGIN}/api/cli` }, ORIGIN), 30);
      expect(all.filter((one) => one !== undefined)).toHaveLength(19);
    }),
  );
});
