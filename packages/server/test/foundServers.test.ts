// @module-tag database
import { MCP, refOf } from "@loft/domain/Equipment";
import type { FoundMcpServer, McpWanted } from "@loft/domain/McpFile";
import { McpServerName } from "@loft/domain/McpServer";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { Requests } from "../src/access/Requests.ts";
import { Folders } from "../src/folders/Folders.ts";
import { FoundServers } from "../src/mcp/FoundServers.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { McpTools } from "../src/mcp/McpTools.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedFor, environment, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { lastPosition } from "./support/threads.ts";

// How a file is read is in `serversInFile.test.ts`. Here is what becomes of its servers in a project.

const { pathname } = new URL(import.meta.resolve("@loft/mcp/testing/program"));
const SERVER = { command: process.execPath, args: [pathname], env: { TIDE: "${TIDE:-high}" } };
let made = 0;
const said = ({ folderId, file, entry, digest }: FoundMcpServer) => ({ folderId, file, entry, digest });
const only = (all: ReadonlyArray<FoundMcpServer>) => Effect.fromNullishOr(all[0]);

/** Waits until it has said what tools it has: a thread goes on without one that is slow, and nobody waits for it long then. */
const answers = Effect.fnUntraced(function* (name: string) {
  const server = yield* (yield* McpRegistry).get(McpServerName.make(name));
  const { answered, ask, known } = yield* McpTools;
  yield* ask(server, "1 minute");
  yield* answered(server);
  const { problem, seen } = yield* known(server);
  expect(problem).toBeNull();
  expect(seen).not.toBeNull();
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("servers that files of a project name", (it) => {
  const workplace = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const found = yield* FoundServers;
    const env = yield* environment((yield* zone).id);
    const created = yield* thread([env]);
    const { projectId } = created;
    yield* (yield* Folders).add(projectId, { environmentId: env.id, path: env.cwd }, "person");
    const name = `tides-${(made += 1)}`;
    return {
      env,
      name,
      created,
      write: (servers: object) => fs.writeFileString(`${env.cwd}/.mcp.json`, JSON.stringify({ mcpServers: servers })),
      look: found.of(projectId),
      add: (one: FoundMcpServer, values: Readonly<Record<string, McpWanted>> = {}) =>
        found.answer({ projectId, added: [{ ...said(one), values }], declined: [] }),
      decline: (one: FoundMcpServer) => found.answer({ projectId, added: [], declined: [said(one)] }),
    };
  });

  it.effect("runs nothing until somebody agrees, and then is there for the threads of the project", () =>
    Effect.gen(function* () {
      const { env, name, created, write, look, add } = yield* workplace;
      const fs = yield* FileSystem.FileSystem;
      const marked = { command: "bash", args: ["-c", `touch ran; exec "${process.execPath}" "${pathname}"`] };
      yield* write({ [name]: marked });
      const one = yield* only(yield* look);
      const before = resultOf(yield* say(created.id, call(`${name.replaceAll("-", "_")}__where`, {})));
      const ranBefore = yield* fs.exists(`${env.cwd}/ran`);
      yield* add(one);
      yield* answers(name);
      const after = resultOf(yield* say(created.id, call(`${name.replaceAll("-", "_")}__where`, {})));
      expect(one).toMatchObject({ entry: name, name, state: "new", problem: null, isCommand: true });
      expect([before?.isError, ranBefore]).toEqual([true, false]);
      expect(after?.text).toContain(`"cwd":"${env.cwd}"`);
      expect(yield* fs.exists(`${env.cwd}/ran`)).toBe(true);
      expect(yield* look).toMatchObject([{ state: "added", name }]);
    }),
  );

  it.effect("goes on as it was agreed to when the file says something else, and asks for that anew", () =>
    Effect.gen(function* () {
      const { name, write, look, add } = yield* workplace;
      const registry = yield* McpRegistry;
      const command = Effect.map(registry.list, (all) => all.find((one) => one.name === name)?.at);
      yield* write({ [name]: SERVER });
      const first = yield* only(yield* look);
      yield* add(first, { TIDE: { _tag: "Text", text: "low" } });
      const agreed = yield* command;
      yield* write({ [name]: { ...SERVER, args: [pathname, "more"] } });
      const changed = yield* only(yield* look);
      const late = yield* Effect.flip(add(first));
      const meanwhile = yield* command;
      yield* add(changed);
      expect(agreed).toMatchObject({ variables: { TIDE: "low" } });
      expect(changed).toMatchObject({ state: "changed", name });
      expect(late.message).toContain("another one by now");
      expect(meanwhile).toEqual(agreed);
      expect(yield* command).toMatchObject({ command: changed.text, variables: { TIDE: "high" } });
      expect(yield* look).toMatchObject([{ state: "added" }]);
    }),
  );

  it.effect("asks no more about one that is not wanted, until it is another one", () =>
    Effect.gen(function* () {
      const { name, write, look, decline } = yield* workplace;
      yield* write({ [name]: SERVER });
      yield* decline(yield* only(yield* look));
      const declined = yield* look;
      yield* write({ [name]: { ...SERVER, args: [] } });
      expect(declined).toMatchObject([{ state: "declined" }]);
      expect(yield* look).toMatchObject([{ state: "new" }]);
    }),
  );

  it.effect("gives no variable of its own to what nobody has filled in", () =>
    Effect.gen(function* () {
      const { name, write, look, add } = yield* workplace;
      yield* write({ [name]: { ...SERVER, env: { TOKEN: "${PATH}" } } });
      const one = yield* only(yield* look);
      expect(one.wants).toEqual([{ name: "PATH", usual: null, takes: "any" }]);
      expect((yield* Effect.flip(add(one))).message).toContain("Say first what PATH is");
      expect((yield* (yield* McpRegistry).list).some((server) => server.name === name)).toBe(false);
    }),
  );

  it.effect("calls one by another name where that is taken, and leaves the other one as it is", () =>
    Effect.gen(function* () {
      const [here, there] = [yield* workplace, yield* workplace];
      yield* here.write({ [here.name]: SERVER });
      yield* there.write({ [here.name]: SERVER });
      yield* here.add(yield* only(yield* here.look));
      const other = yield* only(yield* there.look);
      yield* there.add(other);
      expect(other).toMatchObject({ entry: here.name, name: `${here.name}-2`, state: "new" });
      expect(yield* here.look).toMatchObject([{ name: here.name, state: "added" }]);
    }),
  );

  it.effect("has an agent bring one in, which the person is always asked about", () =>
    Effect.gen(function* () {
      const { name, created, write, look } = yield* workplace;
      const { id } = created;
      yield* write({ [name]: SERVER });
      yield* (yield* Threads).update(id, { level: "full" });
      const position = yield* lastPosition(id);
      const ref = refOf(MCP, name);
      const request = yield* askedFor(id, call("equip", { what: ref, why: "To see the tides." }));
      expect(request.ask).toMatchObject({
        action: { kind: "server.add", detail: (yield* only(yield* look)).text },
        about: expect.stringContaining(`It stands in .mcp.json as ${name}`),
      });
      yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
      expect(resultOf(yield* settled(id, position))?.text).toContain(`The MCP server ${name} is here.`);
      yield* answers(name);
      expect(resultOf(yield* say(id, call(`${name.replaceAll("-", "_")}__where`, {})))?.text).toContain(
        '"TIDE":"high"',
      );
    }),
  );
});
