// @module-tag database
import { atAddress } from "@loft/domain/McpServer";
import { failureOf } from "@loft/domain/testing/forFile";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Fiber from "effect/Fiber";
import { ModelId } from "@loft/domain/Model";
import { waitUntil } from "@loft/domain/testing/waiting";
import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import * as Domain from "@loft/domain/McpServer";
import { ZoneId } from "@loft/domain/Zone";
import { startAuthServer, startProtectedServer } from "@loft/mcp/testing/authServer";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import type { Server } from "./support/loft/apiServer.ts";
import { localAs, WITH_LOCAL } from "./support/loft/local.ts";
import { comeBackElsewhere, shellLinkIn } from "./support/kits/serviceSignIn.ts";
import { wayBackIn } from "@loft/domain/wayBack";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { forFile } from "./support/forFile.ts";

const scope = await forFile(Effect.scope);
const outside = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Scope.provide(effect, scope);

const machine = await forFile(makeMachine);
let server = await forFile(machine.start(WITH_LOCAL));
await forFile(server.request("POST /api/auth/setup", { body: { secret: server.setupSecret(), password: PASSWORD } }));
const session = await forFile(
  Effect.gen(function* () {
    return cookieOf(yield* signIn(server));
  }),
);

const json = <A, I>(schema: Schema.Codec<A, I>) => Schema.decodeUnknownSync(Schema.fromJsonString(schema));
const decodeText = json(Schema.String);

let loft = await forFile(server.loft({ cookie: session }));

const [zone] = await forFile(loft["zones.list"]());
const zones = zone === undefined ? NO_ZONE : onlyIn(zone.id);
const named = (name: string) => ({ name: Domain.McpServerName.make(name) });
const add = (name: string, url: string, more: Partial<Domain.CreateMcpServer> = {}) =>
  loft["mcp.create"]({
    ...named(name),
    at: atAddress(url, true),
    signIn: { _tag: "None" },
    zones,
    level: "on",
    ...more,
  });
const OAUTH = { signIn: { _tag: "OAuth" } } as const;

/** Starts a sign-in as the app does, and goes to the page as the browser does, up to the way back. */
const startSignIn = Effect.fnUntraced(function* (name: string, on: Server = server, more = {}) {
  const started = yield* on.request(`POST /api/mcp/servers/${name}/sign-in`, {
    headers: { cookie: session },
    body: { client: null, ...more },
  });
  const page = yield* Effect.promise(() => fetch(decodeText(started.text), { redirect: "manual" }));
  const back = new URL(page.headers.get("location") ?? "");
  return { started, browser: cookieOf(started), back, path: `${back.pathname}${back.search}` };
});
const comeBack = Effect.fnUntraced(function* (path: string, headers: Record<string, string>) {
  const { host } = server;
  const response = yield* Effect.promise(() => fetch(`http://${host}${path}`, { redirect: "manual", headers }));
  const location = response.headers.get("location");
  return { status: response.status, end: location === null ? null : new URL(location).searchParams.get("signIn") };
});
const refOf = Effect.fnUntraced(function* (name: string) {
  const found = (yield* loft["mcp.list"]()).find((one) => one.name === name);
  return found?.signIn._tag === "OAuth" ? found.signIn.ref : undefined;
});
const secret = (value: string) => ({ description: "", zones, value: { _tag: "Secret", value } }) as const;
const KEY = CredentialRef.make("loft/key");
const status = (name: string) => loft["mcp.status"](named(name));

// How servers are asked and signed in to is in `mcpSettings.test.ts`. Here are the browser with its cookies, an agent that
// waits, and what the keychain and the settings have of a server.

it.live("signs in through the browser that started it, once, without the session", () =>
  Effect.gen(function* () {
    const auth = yield* outside(startAuthServer());
    const url = yield* outside(startProtectedServer(auth));
    yield* add("tracker", url, OAUTH);
    expect(yield* status("tracker")).toMatchObject({ problem: { kind: "SignIn" }, about: null });

    const { started, browser, back, path } = yield* startSignIn("tracker");
    expect(back.origin).toBe(`http://${server.host}`);
    for (const attribute of ["HttpOnly", "SameSite=Lax", "Path=/"]) {
      expect(started.cookie).toContain(attribute);
    }
    expect(started.cookie).not.toContain(session.split("=")[1]);

    const forged = path.replace(/state=\w+/, `state=${"0".repeat(64)}`);
    expect(yield* comeBack(forged, { cookie: browser })).toEqual({ status: 303, end: "unknown" });
    // Who knows the address, but is not the browser: signed in to Loft or not.
    for (const headers of [{}, { cookie: session }, { cookie: `${browser.split("=")[0]}=guess` }]) {
      expect(yield* comeBack(path, headers)).toEqual({ status: 200, end: null });
    }
    expect(yield* refOf("tracker")).toBeNull();

    // The session's cookie does not come along from another site.
    expect(yield* comeBack(path, { cookie: browser })).toEqual({ status: 303, end: "done" });
    expect(yield* refOf("tracker")).toBe("loft/mcp-tracker");
    expect(yield* status("tracker")).toMatchObject({ problem: null, about: { title: "Issue Tracker" } });

    expect(yield* comeBack(path, { cookie: browser })).toEqual({ status: 303, end: "unknown" });
    expect(yield* status("tracker")).toMatchObject({ problem: null });
  }),
);

it.live("leads a browser that comes back for the desktop app to that", () =>
  Effect.gen(function* () {
    const auth = yield* outside(startAuthServer());
    yield* add("shelled", yield* outside(startProtectedServer(auth)), OAUTH);
    const { browser, path } = yield* startSignIn("shelled", server, { fromShell: true });
    const link = shellLinkIn(yield* comeBackElsewhere(server, path, {})) ?? "";
    expect(link.startsWith(`loft://${server.host}/sign-in/mcp?`)).toBe(true);
    expect(yield* comeBack(wayBackIn("mcp", link) ?? "", { cookie: browser })).toEqual({ status: 303, end: "done" });
  }),
);

it.live("lets a call that needs more access go on by itself once the person signed in", () =>
  Effect.gen(function* () {
    const auth = yield* outside(startAuthServer());
    yield* add("scoped", yield* outside(startProtectedServer(auth)), OAUTH);
    const first = yield* startSignIn("scoped");
    expect(yield* comeBack(first.path, { cookie: first.browser })).toMatchObject({ end: "done" });

    const project = yield* loft["projects.create"]({
      parentId: null,
      zoneId: ZoneId.make(zone?.id ?? ""),
      name: "scoped",
      settings: {},
    });
    const { id } = yield* loft["threads.start"]({
      place: { parentId: project.id, environmentIds: [] },
      model: ModelId.make("demo/echo"),
      effort: null,
      message: { text: '! scoped__add {"a":1,"b":2}', attachmentIds: [] },
    });
    const [request] = yield* loft["requests.ofThread"]({ threadId: id }).pipe(
      waitUntil(`a question of thread ${id}`, (all) => all.length > 0),
    );
    expect(request?.ask).toMatchObject({
      _tag: "Visit",
      from: "scoped",
      message: expect.stringContaining("It asks for more access: write."),
      url: "http://localhost:4401/connections?section=mcp&row=scoped",
    });
    expect(yield* status("scoped")).toMatchObject({ problem: { kind: "Scope" }, about: { title: "Issue Tracker" } });

    const result = yield* Effect.forkChild(
      loft["threads.events"]({ threadId: id, after: null }).pipe(
        Stream.flatMap((event) =>
          Stream.fromIterable(event._tag === "Turns" ? event.turns.flatMap(({ items }) => items) : []),
        ),
        Stream.flatMap(({ content }) => (content._tag === "ToolResult" ? Stream.succeed(content.text) : Stream.empty)),
        Stream.runHead,
        Effect.map(Option.getOrUndefined),
      ),
      { startImmediately: true },
    );
    const second = yield* startSignIn("scoped");
    expect(yield* comeBack(second.path, { cookie: second.browser })).toMatchObject({ end: "done" });
    expect(yield* Fiber.join(result)).toBe("3");
    expect(yield* status("scoped")).toMatchObject({ problem: null });
  }),
);

it.live("keeps the credential that a server is signed in with", () =>
  Effect.gen(function* () {
    yield* loft["credentials.create"]({ store: OWN_STORE, name: "key", ...secret("right") });
    yield* add("keyed", "http://127.0.0.1:9/", { signIn: { _tag: "Credential", ref: KEY } });
    expect(yield* failureOf(loft["credentials.remove"]({ ref: KEY }))).toContain("keyed");
  }),
);

it.live("forgets a server with its sign-in and all that settings say of it", () =>
  Effect.gen(function* () {
    const auth = yield* outside(startAuthServer());
    const url = yield* outside(startProtectedServer(auth));
    yield* add("gone", url, OAUTH);
    expect((yield* loft["settings.get"]()).equipment).toMatchObject({ "mcp/gone": "on" });
    const { browser, path } = yield* startSignIn("gone");
    yield* comeBack(path, { cookie: browser });

    const refs = Effect.fnUntraced(function* () {
      return (yield* loft["credentials.list"]()).credentials.map(({ ref }) => ref);
    });
    expect(yield* refs()).toContain("loft/mcp-gone");

    // One that was started before does not finish after.
    const late = yield* startSignIn("gone");
    yield* loft["mcp.remove"](named("gone"));
    expect(yield* comeBack(late.path, { cookie: late.browser })).toEqual({ status: 303, end: "unknown" });
    expect((yield* loft["settings.get"]()).equipment).not.toHaveProperty(["mcp/gone"]);
    expect((yield* loft["mcp.list"]()).map(({ name }) => name)).not.toContain("gone");
    expect(yield* refs()).not.toContain("loft/mcp-gone");
  }),
);

it.live("runs a command that is tried for no longer than that", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { id: environmentId } = yield* localAs(loft, { name: "quayside", zones });
    const file = `${yield* fs.makeTempDirectoryScoped()}/pid`;
    const { pathname } = new URL(import.meta.resolve("@loft/mcp/testing/program"));
    const command = `echo $$ > "${file}"; exec "${process.execPath}" "${pathname}"`;
    const at = { _tag: "Command", environmentId, command, folder: null, variables: {}, credentials: {} } as const;
    expect(yield* loft["mcp.try"]({ at })).toMatchObject({ problem: null });
    const pid = Number(yield* fs.readFileString(file));
    yield* Effect.try(() => process.kill(pid, 0)).pipe(
      Effect.isSuccess,
      waitUntil(`the end of ${pid}`, (lives) => !lives),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live("tries a command in an environment, and keeps what it is given with a server that runs one", () =>
  Effect.gen(function* () {
    const { id: environmentId } = yield* localAs(loft, { name: "quayside", zones });
    const TIDES = CredentialRef.make("loft/tides");
    yield* loft["credentials.create"]({ store: OWN_STORE, name: "tides", ...secret("low-water") });
    const { pathname } = new URL(import.meta.resolve("@loft/mcp/testing/program"));
    const at: Domain.McpAt = {
      _tag: "Command",
      environmentId,
      command: `"${process.execPath}" "${pathname}"`,
      folder: null,
      variables: { TIDE: "high", A: "1" },
      credentials: { TOKEN: TIDES },
    };
    const trial = yield* loft["mcp.try"]({ at });
    const failing = String.raw`printf 'Error: no such tide\n    at tides (server.js:1:2)\n' >&2; exit 4`;
    const broken = yield* loft["mcp.try"]({ at: { ...at, command: failing } });
    const other = yield* loft["zones.create"]({ name: "Elsewhere", settings: {} });
    const useless = yield* failureOf(
      loft["mcp.create"]({ ...named("away"), at, signIn: { _tag: "None" }, zones: onlyIn(other.id), level: null }),
    );
    const made = yield* loft["mcp.create"]({ ...named("tides"), at, signIn: { _tag: "None" }, zones, level: null });
    const listed = (yield* loft["mcp.list"]()).find(({ name }) => name === "tides");
    const signedIn = yield* failureOf(
      loft["mcp.save"]({ ...named("tides"), at, signIn: { _tag: "Credential", ref: KEY }, zones }),
    );
    expect(trial).toMatchObject({
      problem: null,
      about: { title: "Tides", tools: [{ name: "where" }, { name: "wait" }, { name: "quit" }] },
    });
    expect(broken.problem?.text).toBe(
      "It can't be reached: it ended with exit code 4, and said last: Error: no such tide.",
    );
    expect(useless).toContain("quayside is in none of these zones");
    expect(listed).toEqual(made);
    expect(yield* status("tides")).toMatchObject({ problem: null, about: { title: "Tides" } });
    expect(signedIn).toContain("given its credentials in variables");
    expect(yield* failureOf(loft["credentials.remove"]({ ref: TIDES }))).toContain("tides");
  }),
);
