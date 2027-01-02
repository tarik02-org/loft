// @module-tag database
import * as Tool from "@loft/engine/Tool";
import { CallId } from "@loft/domain/CallId";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { makePlaces } from "../src/agent/PlacesLive.ts";
import { fileTools, makeImages } from "../src/environments/fileTools.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { makeBeginOnce, makeSending } from "../src/agent/sending.ts";
import { SentCalls } from "../src/mcp/SentCalls.ts";
import { thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

const LOOK = { target: "notes/list", category: "read", mayRepeat: true } as const;
const callOf = (callId: string, inScript = false) => ({
  callId: CallId.make(callId),
  inScript,
  output: () => {},
  resumes: () => true,
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("finishes an edit here once the file is open and never applies it twice", () =>
    Effect.gen(function* () {
      const { id, projectId } = yield* thread();
      const files = yield* WorkspaceFiles;
      const path = "/workspace/tide";
      yield* files.write(projectId, path, new TextEncoder().encode("high"));
      const text = Effect.map(files.read(projectId, path), (bytes) => new TextDecoder().decode(bytes));
      const place = yield* (yield* makePlaces()).named(id, "workspace");
      let opened = false;
      const open = Effect.fnUntraced(function* () {
        const env = yield* place.open;
        opened = true;
        return env;
      });
      const tools = fileTools(open, yield* makeImages(), yield* makeBeginOnce(id));
      const edit = yield* Effect.fromNullishOr(tools.find(({ name }) => name === "edit"));
      const run = edit.run({ path, edits: [{ oldText: "high", newText: "very high" }] }, callOf("s/c1", true));
      const atHandover: Array<string> = [];
      yield* run.pipe(
        Effect.provideService(
          Tool.CallNeedsEnd,
          Effect.gen(function* () {
            atHandover.push(opened ? yield* text : "not open");
            return () => {};
          }),
        ),
      );
      expect(atHandover).toEqual(["high"]);
      expect((yield* Effect.flip(run)).message).toBe(Tool.CUT_OFF);
      expect(yield* text).toBe("very high");
    }),
  );

  it.effect("makes no call again of which nobody knows how far it got, unless that is harmless", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const sending = yield* makeSending(id);
      const first = yield* sending.begin(callOf("a"), { text: "x" }, LOOK);
      yield* (yield* SentCalls).sent({ threadId: id, callId: CallId.make("a") });
      const again = yield* sending.begin(callOf("a"), { text: "x" }, LOOK);
      const refused = yield* Effect.flip(sending.begin(callOf("a"), { text: "x" }, { ...LOOK, mayRepeat: false }));
      // Another one was not sent yet.
      const other = yield* sending.begin(callOf("b"), {}, { ...LOOK, mayRepeat: false });
      const seen = { inputs: [first.input, again.input, other.input], refused: refused.message };
      expect(seen.inputs).toEqual([{ text: "x" }, { text: "x" }, {}]);
      expect(seen.refused).toContain("It was not called again");
    }),
  );

  it.effect("sends nothing that is no object, and keeps what only a script has seen", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const sending = yield* makeSending(id);
      const calls = yield* SentCalls;
      const wrong = yield* Effect.flip(sending.begin(callOf("a"), "text", LOOK));
      for (const [callId, inScript] of [
        ["s/c1", true],
        ["s/c2", false],
      ] as const) {
        yield* calls.sent({ threadId: id, callId: CallId.make(callId) });
        yield* sending.answered(callOf(callId, inScript), `${"long ".repeat(2000)}end`);
      }
      const outputs = yield* calls.outputs({ threadId: id, callId: CallId.make("s") });
      const seen = { wrong: wrong.message, kept: [...outputs.keys()], text: outputs.get(CallId.make("s/c1")) ?? "" };
      expect(seen.wrong).toBe("The arguments are not a JSON object");
      expect(seen.kept).toEqual(["s/c1"]);
      expect(seen.text).toMatch(/^long long /);
      expect(seen.text).toBe(`${"long ".repeat(2000)}end`);
    }),
  );
});
