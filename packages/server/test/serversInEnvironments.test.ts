import { waitUntil } from "@loft/domain/testing/waiting";
import { CredentialRef } from "@loft/domain/Credential";
import type { Environment } from "@loft/domain/Environment";
import { atAddress } from "@loft/domain/McpServer";
import type { McpAt } from "@loft/domain/McpServer";
import { programHere } from "@loft/domain/testing/programHere";
import { makeTracker } from "@loft/mcp/testing/harness";
import { modern, serve } from "@loft/mcp/testing/servers";
import type { Handler } from "@loft/mcp/testing/servers";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import * as NodeCertificates from "../src/adapters/NodeCertificates.ts";
import { Places } from "../src/agent/Places.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { EnvironmentPortsLive } from "../src/environments/EnvironmentPortsLive.ts";
import { EnvironmentPrograms } from "../src/environments/EnvironmentPrograms.ts";
import { Folders } from "../src/folders/Folders.ts";
import { Machines } from "../src/machines/Machines.ts";
import { McpInside } from "../src/mcp/McpInside.ts";
import { McpInsideLive } from "../src/mcp/McpInsideLive.ts";
import { ThreadServerStore } from "../src/mcp/ThreadServerStore.ts";
import { ThreadServerStoreTest } from "../src/mcp/ThreadServerStoreTest.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { Certificates } from "../src/secrets/Certificates.ts";
import { forFile } from "./support/forFile.ts";
import { overSsh, SSHD } from "./support/kits/sshHere.ts";
import { arrived, awake, bringProvider, endMachines, folders, made } from "./support/kits/machinery.ts";
import { keychainHere, MachinesHere } from "./support/kits/machinesHere.ts";
import { startOutside } from "./support/kits/mcpServer.ts";
import { makeServersHere } from "./support/kits/serversHere.ts";
import { folderHere, localIn } from "./support/kits/terminalsHere.ts";
import { freePort } from "./support/localServer.ts";

endMachines();
const hasSshd = (await forFile(programHere(SSHD))) !== undefined;

const { pathname } = new URL(import.meta.resolve("@loft/mcp/testing/program"));
const SERVER = `"${process.execPath}" "${pathname}"`;
const TOKEN = CredentialRef.make("loft/tides");

const unused = Effect.die(new Error("Nobody asks for it here"));
/** Where commands of the thread begin. */
let begins: string | undefined;
const Ground = McpInsideLive.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.mock(Folders, {
        beginOf: () => Effect.sync(() => (begins === undefined ? undefined : { path: begins, isOfProject: true })),
      }),
      Layer.mock(Terminals, {}),
      ThreadServerStoreTest,
      Layer.mock(Credentials, {
        current: () => Effect.succeed({ _tag: "Secret", value: Redacted.make("low-water") }),
      }),
      Layer.mock(Places, {
        named: (_id, name) =>
          Effect.succeed({
            name: name ?? "",
            isWholeComputer: false,
            canBeUsed: Effect.void,
            look: () => unused,
            open: unused,
            openFile: () => unused,
            writeFile: () => unused,
            filesAt: () => unused,
            makeExecutable: () => unused,
            copies: "never",
            gives: [],
            begun: () => Effect.succeed(false),
            run: () => unused,
          }),
      }),
    ),
  ),
  Layer.provideMerge(EnvironmentPortsLive),
  Layer.provideMerge(MachinesHere),
);

/** A thread that has these environments, and the servers in them. */
const threadIn = Effect.fnUntraced(function* (environments: ReadonlyArray<Environment>) {
  begins = undefined;
  // Without the scope of the test, in which all would go on until that ends.
  const own = Context.pick(Catalog, Folders, Machines, McpInside, Places, Terminals, ThreadServerStore);
  const where = Layer.succeedContext(own(yield* Effect.context<Layer.Success<typeof Ground>>()));
  return yield* makeServersHere({ where, environments: () => environments });
});
const command = ({ id }: Environment, more: Partial<Extract<McpAt, { readonly _tag: "Command" }>> = {}): McpAt => ({
  _tag: "Command",
  environmentId: id,
  command: SERVER,
  folder: null,
  variables: {},
  credentials: {},
  ...more,
});
const Where = Schema.Struct({
  cwd: Schema.String,
  pid: Schema.Int,
  TIDE: Schema.NullOr(Schema.String),
  TOKEN: Schema.NullOr(Schema.String),
});
const decodeWhere = Schema.decodeEffect(Schema.fromJsonString(Where));
/** What a call has answered, or what went wrong with it. */
const asWhere = Effect.fnUntraced(function* ({ text, isError }: { readonly text: string; readonly isError: boolean }) {
  expect(isError ? text : "").toBe("");
  return yield* decodeWhere(text);
});

/** Waits until a process of this computer is over. */
const isOver = Effect.fnUntraced(function* (environment: Environment, pid: number) {
  const { print } = yield* EnvironmentPrograms;
  yield* print(environment, ["bash", "-c", `kill -0 ${pid} 2>/dev/null`], {
    cwd: "~",
    timeout: Duration.seconds(10),
    maxSize: 100,
  }).pipe(waitUntil(`the end of ${pid}`, ({ exitCode }) => exitCode !== 0));
});

layer(Ground, { excludeTestServices: true, timeout: "1 minute" })("MCP servers in environments", (it) => {
  it.effect("runs a command where those of the thread begin, once for all of its calls, and ends it with them", () =>
    Effect.gen(function* () {
      const folder = yield* folderHere;
      const environment = yield* localIn(folder);
      const { add, start } = yield* threadIn([environment]);
      begins = folder;
      const { uses } = yield* keychainHere;
      yield* add(command(environment, { variables: { TIDE: "at 'dawn'" }, credentials: { TOKEN } }), {
        name: "tides",
      });
      const { call, offerOfAll, end } = yield* start;
      const names = (yield* offerOfAll).tools.map(({ name }) => name);
      const first = yield* asWhere(yield* call("tides__where"));
      const second = yield* asWhere(yield* call("tides__where"));
      yield* end;
      yield* isOver(environment, first.pid);
      expect(names).toEqual(["tides__where", "tides__wait", "tides__quit"]);
      expect(first).toEqual({ cwd: folder, pid: first.pid, TIDE: "at 'dawn'", TOKEN: "low-water" });
      expect(second).toEqual(first);
      expect(uses).toContainEqual({ ref: TOKEN, by: "mcpServer", at: "tides" });
    }),
  );

  it.effect("says why a server ended, without what it was given, and starts it anew for the next call", () =>
    Effect.gen(function* () {
      const environment = yield* localIn(yield* folderHere);
      const { add, start } = yield* threadIn([environment]);
      yield* add(command(environment, { credentials: { TOKEN } }), { name: "tides" });
      const { call } = yield* start;
      const before = yield* asWhere(yield* call("tides__where"));
      const quit = yield* call("tides__quit");
      const after = yield* asWhere(yield* call("tides__where"));
      expect(quit).toMatchObject({ isError: true, text: expect.stringContaining("it ended with exit code 3") });
      expect(quit.text).toContain("No more of");
      expect(quit.text).not.toContain("low-water");
      expect(after.pid).not.toBe(before.pid);
    }),
  );

  it.effect("has a server only where its environment is", () =>
    Effect.gen(function* () {
      const environment = yield* localIn(yield* folderHere);
      const { add, start } = yield* threadIn([]);
      yield* add(command(environment), { name: "tides" });
      const { offer, call } = yield* start;
      expect((yield* offer).tools).toEqual([]);
      expect((yield* call("tides__where")).isError).toBe(true);
    }),
  );

  it.effect("wakes a machine for a call, and not for what is known of its server", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box } = yield* awake(of);
      const { add, start } = yield* threadIn([box]);
      yield* add(command(box), { name: "tides" });
      const { offer, offerOfAll, call } = yield* start;
      expect((yield* offerOfAll).tools).toHaveLength(3);
      const before = yield* asWhere(yield* call("tides__where"));
      yield* (yield* Machines).update(box.id, { wanted: "cold" });
      yield* arrived(box.id, "cold");
      const asleep = [(yield* offer).tools.length, (yield* offer).prompt.includes("missing"), yield* made(of)];
      const after = yield* asWhere(yield* call("tides__where"));
      expect(asleep).toMatchObject([3, false, [{ asleep: true }]]);
      expect(after.pid).not.toBe(before.pid);
      expect(yield* made(of)).toMatchObject([{ asleep: false }]);
    }),
  );

  it.effect("asks a server at an address there, and follows it to no other one", () =>
    Effect.gen(function* () {
      const environment = yield* localIn(yield* folderHere);
      const asked: Array<string> = [];
      const elsewhere = yield* startOutside(() => (request) => {
        asked.push(request.url);
        return Effect.succeed(new Response(null, { status: 500 }));
      });
      const { serve: answers } = modern(() => makeTracker());
      const { url } = yield* startOutside((): Handler => (request) => {
        const { pathname: path, origin } = new URL(request.url);
        return path === "/mcp/"
          ? answers(request)
          : Effect.succeed(
              new Response(null, {
                status: 307,
                headers: { location: path === "/mcp" ? `${origin}/mcp/` : elsewhere.url },
              }),
            );
      });
      const at = (path: string): McpAt => ({
        _tag: "AddressThere",
        environmentId: environment.id,
        url: new URL(path, url).href,
      });
      const { add, start } = yield* threadIn([environment]);
      yield* add(at("/mcp"), { name: "tracker" });
      yield* add(at("/away"), { name: "away" });
      const { offerOfAll, call } = yield* start;
      const { prompt } = yield* offerOfAll;
      expect((yield* call("tracker__add", { a: 1, b: 2 })).text).toBe("3");
      expect(prompt).toContain(`it leads to ${new URL(elsewhere.url).origin}`);
      expect(asked).toEqual([]);
    }),
  );

  it.effect("asks one over TLS whatever its certificate, and lets nobody else by without a check", () =>
    Effect.gen(function* () {
      const environment = yield* localIn(yield* folderHere);
      const { certificate, key } = yield* Effect.flatMap(Certificates, ({ make }) => make).pipe(
        Effect.provide(NodeCertificates.layer),
      );
      const tls = { cert: certificate, key: Redacted.value(key) };
      const elsewhere = yield* serve(() => () => Effect.succeed(new Response("strange")), 0, undefined, tls);
      const { serve: answers } = modern(() => makeTracker());
      const origin = yield* serve(
        () => (request) =>
          new URL(request.url).pathname === "/away"
            ? Effect.succeed(new Response(null, { status: 307, headers: { location: elsewhere } }))
            : answers(request),
        0,
        undefined,
        tls,
      );
      const { port } = new URL(origin);
      const at = (path: string): McpAt => ({
        _tag: "AddressThere",
        environmentId: environment.id,
        url: `https://localhost:${port}${path}`,
      });
      const { add, start } = yield* threadIn([environment]);
      yield* add(at("/mcp"), { name: "tracker" });
      yield* add(at("/away"), { name: "away" });
      yield* add(atAddress(`https://127.0.0.1:${port}/mcp`, true), { name: "outside" });
      const { offerOfAll, call } = yield* start;
      const { prompt } = yield* offerOfAll;
      expect(yield* call("tracker__add", { a: 1, b: 2 })).toMatchObject({ text: "3", isError: false });
      expect(prompt).toContain(`it leads to ${new URL(elsewhere).origin}`);
      expect(prompt).toMatch(/`outside`.* is missing: It can't be reached: .*certificate/);
    }),
  );

  it.effect("says of an address over TLS that nobody listens there", () =>
    Effect.gen(function* () {
      const environment = yield* localIn(yield* folderHere);
      const port = yield* freePort;
      const { add, start } = yield* threadIn([environment]);
      yield* add(
        { _tag: "AddressThere", environmentId: environment.id, url: `https://localhost:${port}/mcp` },
        { name: "none" },
      );
      const { offerOfAll } = yield* start;
      expect((yield* offerOfAll).prompt).toContain(`It can't be reached: Nothing listens on port ${port}.`);
    }),
  );

  it.effect.skipIf(!hasSshd)("runs one over SSH, and starts it anew once the connection was lost in a call", () =>
    Effect.gen(function* () {
      const { machine, cwd, breakOff } = yield* overSsh();
      const here = yield* localIn(cwd);
      const { add, start } = yield* threadIn([machine]);
      yield* add(command(machine, { variables: { TIDE: "at 'dawn'" }, credentials: { TOKEN } }), { name: "tides" });
      yield* add(command(machine, { command: `${SERVER} 2>> "${cwd}/said"` }), { name: "slow" });
      const { call } = yield* start;
      const first = yield* asWhere(yield* call("tides__where"));
      const quit = yield* call("tides__quit");
      const before = yield* asWhere(yield* call("slow__where"));
      const waiting = yield* Effect.forkChild(call("slow__wait"));
      yield* (yield* FileSystem.FileSystem)
        .readFileString(`${cwd}/said`)
        .pipe(waitUntil("the call to have come", (said) => said.includes("It waits")));
      yield* breakOff;
      const lost = yield* Fiber.join(waiting);
      const after = yield* asWhere(yield* call("slow__where"));
      yield* isOver(here, before.pid);
      expect(first).toEqual({ cwd: `${cwd}/home`, pid: first.pid, TIDE: "at 'dawn'", TOKEN: "low-water" });
      expect(quit.text).toContain("it ended with exit code 3, and said last: It begins No more of *");
      expect(lost).toMatchObject({
        isError: true,
        text: expect.stringContaining("It may have been done all the same"),
      });
      expect(after.pid).not.toBe(before.pid);
    }),
  );
});
