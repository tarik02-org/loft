// @module-tag database
import { OWN_STORE } from "@loft/domain/Credential";
import { onlyIn } from "@loft/domain/Zones";
import { Commands } from "@loft/plugin/server/Commands";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { call, linesIn, programEnd, resultOf } from "./support/plain.ts";
import { Folders } from "../src/folders/Folders.ts";
import { Threads } from "../src/threads/Threads.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { askedBy, environment, thread, zone, start, settled } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { FREE_CREDENTIALS, ofOwn, zoneSays } from "./support/policies.ts";
import { ask } from "./support/tools.ts";

const probe = ServerPlugin.make({
  id: "probe",
  name: "Probe",
  description: "",
  layer: Tools.add({
    instructions: "",
    tools: [
      PluginTool.make({
        name: "print",
        category: "read",
        description: "",
        input: Schema.Struct({
          at: Schema.optionalKey(Schema.String),
          cwd: Schema.optionalKey(Schema.String),
          command: Schema.optionalKey(Schema.String),
          word: Schema.optionalKey(Schema.String),
          credentials: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
          timeout: Schema.optionalKey(Schema.Finite),
        }),
        run: Effect.fnUntraced(function* ({ command, word = "", ...options }) {
          const commands = yield* Commands;
          const result = yield* command === undefined
            ? commands.run({ ...options, argv: ["printf", "%s", word] })
            : commands.shell({ ...options, command });
          return result.isCut ? `cut ${result.stdout.length}` : `${result.exitCode}:${result.stdout}:${result.stderr}`;
        }),
      }),
    ],
  }),
});

const tool = "probe__print";

layer(LoftTest({ plugins: [probe] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("passes literal arguments, and uses a shell only on request in this thread's environment", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      const { id, projectId } = yield* thread([env]);
      yield* (yield* Folders).add(projectId, { environmentId: env.id, path: env.cwd }, "person");
      expect(yield* ask(id, tool, { command: 'printf %s "$PWD"' })).toBe(`0:${env.cwd}:`);

      const word = "$(echo wrong) * ' \"";
      expect(yield* ask(id, tool, { word })).toBe(`0:${word}:`);
      expect(
        yield* ask(id, tool, { at: env.name, cwd: env.cwd, command: 'printf %s "$PWD"; printf error >&2; exit 7' }),
      ).toBe(`7:${env.cwd}:error`);

      const other = yield* environment(zoneId);
      expect(yield* ask((yield* thread([other])).id, tool, { at: env.name, word })).toContain("not attached");
      expect(yield* ask((yield* thread([other, env])).id, tool, { word })).toContain("Say where");
      expect(yield* ask(id, tool, { at: "workspace", word })).toContain("not attached");
    }),
  );

  it.effect("leaves nothing behind on Read only", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id, projectId } = yield* thread([env]);
      yield* (yield* Folders).add(projectId, { environmentId: env.id, path: env.cwd }, "person");
      yield* (yield* Threads).update(id, { level: "read" });

      expect(yield* ask(id, tool, { command: "printf seen > temporary && cat temporary" })).toBe("0:seen:");
      expect(yield* (yield* FileSystem.FileSystem).exists(`${env.cwd}/temporary`)).toBe(false);
    }),
  );

  it.effect("ends the program when the agent stops", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      const file = `${env.cwd}/pid`;
      yield* start(id, call(tool, { cwd: env.cwd, command: "echo $$ > pid; exec sleep 60" }));
      yield* linesIn(file, 1);
      yield* (yield* AgentRunner).stop(id);
      yield* settled(id, 0);
      expect(yield* programEnd(file)).toBe(true);
    }),
  );

  it.effect("does not run a forbidden command even from a read tool", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      yield* zoneSays(zoneId, ofOwn("commands", "always", env.name));
      const { id } = yield* thread([env]);
      yield* start(id, call(tool, { command: "touch unwanted", cwd: env.cwd }));
      const request = yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
      expect(request.ask).toMatchObject({
        action: { kind: "command.run", target: env.name, detail: expect.stringContaining("touch unwanted") },
      });
      yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
      expect(resultOf(yield* settled(id, 0))).toMatchObject({
        isError: true,
        text: expect.stringContaining("command.run"),
      });
      expect(yield* (yield* FileSystem.FileSystem).exists(`${env.cwd}/unwanted`)).toBe(false);
    }),
  );

  it.effect("masks credential values in both streams, bounds output and stops late programs", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      yield* zoneSays(zoneId, ...FREE_CREDENTIALS);
      const ref = yield* (yield* makeKeychain()).create({
        store: OWN_STORE,
        name: "token",
        description: "",
        zones: onlyIn(zoneId),
        value: { _tag: "Secret", value: "made-up-value" },
      });
      const { id } = yield* thread([yield* environment(zoneId)]);
      expect(
        yield* ask(id, tool, { credentials: { TOKEN: ref }, command: 'printf %s "$TOKEN"; printf %s "$TOKEN" >&2' }),
      ).toBe("0:*************:*************");
      expect(yield* ask(id, tool, { command: "printf '%060000d' 1" })).toBe("cut 48000");
      expect(yield* ask(id, tool, { command: "sleep 60", timeout: 1 })).toContain("timed out");
    }),
  );
});
