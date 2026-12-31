// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { quiet, say, start, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import {
  blindPlugin,
  brokenPlugin,
  countPlugin,
  notesPlugin,
  posingPlugin,
  readingPlugin,
  shyPlugin,
  strangePlugin,
} from "./support/kits/pluginsForTests.ts";
import { ofTools, projectSays } from "./support/policies.ts";

const installed = [
  countPlugin,
  brokenPlugin,
  notesPlugin,
  shyPlugin,
  strangePlugin,
  posingPlugin,
  readingPlugin,
  blindPlugin,
];

const NOTES = PluginId.make("notes");
const states = Effect.gen(function* () {
  const infos = yield* Stream.runHead((yield* Plugins).infos);
  const all: ReadonlyArray<PluginInfo> = infos._tag === "Some" ? infos.value : [];
  return Object.fromEntries(all.map(({ id, state }) => [id, state]));
});
const answer = Effect.fnUntraced(function* (id: Thread.ThreadId, tool: string, input: Record<string, unknown> = {}) {
  return resultOf(yield* say(id, call(tool, input)))?.text;
});
/** What the thread asks the person, once it does. */
const asked = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const requests = yield* Requests;
  const [request] = yield* requests
    .ofThread(id)
    .pipe(waitUntil(`an open request of thread ${id}`, (all) => all.some((one) => one.answer === null)));
  return yield* Effect.fromNullishOr(request);
});

layer(LoftThatStops({ plugins: installed }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("gives agents a plugin's tools, and asks before one that a policy has asked", () =>
    onServer(
      Effect.gen(function* () {
        const { id, projectId } = yield* thread();
        yield* projectSays(projectId, ofTools("write", "ask"));
        const before = yield* answer(id, "notes__list");
        yield* start(id, call("notes__add", { text: "milk" }));
        const request = yield* asked(id);
        const unasked = yield* answer(yield* Effect.map(thread(), (other) => other.id), "notes__list");
        yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
        yield* quiet(id, 0);
        const seen = {
          before,
          request,
          unasked,
          after: yield* answer(id, "notes__list"),
          count: yield* answer(id, "count__notes"),
        };
        expect(seen.before).toBe("none");
        expect(seen.request.ask).toMatchObject({
          _tag: "Approval",
          action: { kind: "tool.call", target: "notes/add", detail: '{\n  "text": "milk"\n}' },
        });
        expect(seen.unasked).toBe("none");
        expect(seen.after).toBe("milk");
        expect(seen.count).toBe("1 notes");
      }),
    ),
  );

  it.effect("takes away what a plugin added when it is turned off, with those that need it, and keeps its data", () =>
    Effect.gen(function* () {
      const seen = yield* onServer(
        Effect.gen(function* () {
          const plugins = yield* Plugins;
          const { id } = yield* thread();
          const all = yield* answer(id, "notes__list");
          yield* plugins.turn(NOTES, false);
          const off = { states: yield* states, answer: yield* answer(id, "notes__list") };
          return { all, off };
        }),
      );
      expect(seen.off.states).toMatchObject({ notes: { _tag: "Off" }, count: { _tag: "Waiting", on: "notes" } });
      expect(seen.off.answer).not.toBe(seen.all);
      // It stays off after a restart.
      yield* restart({ plugins: [countPlugin, notesPlugin, shyPlugin] });
      const later = yield* onServer(
        Effect.gen(function* () {
          const before = yield* states;
          yield* (yield* Plugins).turn(NOTES, true);
          const { id } = yield* thread();
          return { before, after: yield* states, answer: yield* answer(id, "notes__list") };
        }),
      );
      expect(later.before).toMatchObject({ notes: { _tag: "Off" } });
      expect(later.after).toMatchObject({ notes: { _tag: "Running" }, count: { _tag: "Running" } });
      expect(later.answer).toBe(seen.all);
    }),
  );
});
