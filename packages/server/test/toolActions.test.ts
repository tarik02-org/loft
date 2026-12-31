// @module-tag database
import type { Word } from "@loft/domain/Permission";
import { CallId } from "@loft/domain/CallId";
import { PluginId } from "@loft/domain/Plugin";
import type { Answer } from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { SentCalls } from "../src/mcp/SentCalls.ts";
import { Plugins } from "../src/plugins/Plugins.ts";
import { Threads } from "../src/threads/Threads.ts";
import { quiet, say, settled, start, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { asked } from "./support/kits/memoryKit.ts";
import { reaching, write } from "./support/kits/outsideAccess.ts";
import { borrowingPlugin, readPlugin, shelfPlugin } from "./support/kits/pluginsForTests.ts";
import { everywhereSays, ofTool } from "./support/policies.ts";

/** What is in the box now. */
let inside = "";
const boxPlugin = ServerPlugin.make({
  id: "box",
  name: "Box",
  description: "Has one thing in it.",
  layer: Tools.addMade(
    Effect.succeed({
      instructions: "",
      tools: [
        PluginTool.make({
          name: "empty",
          category: "dangerous",
          description: "Empties the box.",
          input: Schema.Struct({}),
          asks: {
            action: PluginTool.makeAction({
              plugin: "box",
              name: "empty",
              does: "empty a box",
            }),
            of: () =>
              Effect.sync(() => [
                {
                  target: "box",
                  does: `throw away ${inside}`,
                  detail: `Throws away ${inside}`,
                  pictures: [{ name: "inside.png", mark: inside, file: null }],
                },
              ]),
          },
          run: () => Effect.sync(() => `threw away ${inside}`),
        }),
      ],
    }),
  ),
});
const plugins = [shelfPlugin, borrowingPlugin, readPlugin, boxPlugin];

const ONCE: Answer = { _tag: "Approved" };
const drop = (...things: ReadonlyArray<string>) => call("shelf_drop", { things });
const dropped = (id: Thread.ThreadId, ...things: ReadonlyArray<string>) =>
  Effect.map(say(id, drop(...things)), (items) => resultOf(items)?.text);
const allowing = (...lines: ReadonlyArray<readonly [word: Word, target?: string]>) =>
  everywhereSays(...lines.map(([word, target]) => ofTool("shelf/drop", word, target)));
const turn = (isOn: boolean) => Effect.flatMap(Plugins, (all) => all.turn(PluginId.make("shelf"), isOn));
const infoOf = Effect.fnUntraced(function* (id: string) {
  const infos = Option.getOrElse(yield* Stream.runHead((yield* Plugins).infos), () => []);
  return infos.find((one) => one.id === id);
});

layer(LoftThatStops({ plugins }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("asks the person once about what a tool says that it is about to do, and about nothing else", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        const plain = yield* dropped(id, "cup");
        const never = yield* dropped(id, "precious vase", "wall");
        const position = (yield* (yield* Threads).itemsAfter(id, 0)).at(-1)?.position ?? 0;
        yield* start(id, drop("cup", "precious vase", "precious bowl"));
        const request = yield* asked({ id });
        yield* (yield* Requests).answer(request.id, ONCE);
        const last = resultOf(yield* settled(id, position));
        const seen = { plain, never, ask: request.ask, last: last?.text };
        expect(seen.plain).toBe("dropped cup");
        // Nobody is asked about what cannot be.
        expect(seen.never).toContain("The wall does not drop");
        expect(seen.ask).toMatchObject({
          _tag: "Approval",
          action: {
            kind: "shelf.drop",
            target: "precious vase, precious bowl",
            detail: "The precious vase\n\nThe precious bowl",
          },
        });
        expect(seen.last).toBe("dropped cup and precious vase and precious bowl");
      }),
    ),
  );

  it.effect("asks anew after a restart about what has become something else, and not about what is the same", () =>
    Effect.gen(function* () {
      const asking = Effect.gen(function* () {
        inside = "old papers";
        const { id } = yield* thread();
        yield* start(id, call("box__empty", {}));
        return { id, request: yield* asked({ id }) };
      });
      const [other, same] = yield* onServer(Effect.all([asking, asking]));
      yield* restart({ plugins });
      yield* onServer(
        Effect.gen(function* () {
          yield* (yield* Requests).answer(same.request.id, ONCE);
          expect(resultOf(yield* quiet(same.id, 0))?.text).toBe("threw away old papers");
        }),
      );
      inside = "a passport";
      yield* restart({ plugins });
      yield* onServer(
        Effect.gen(function* () {
          const requests = yield* Requests;
          const shown = yield* asked(other).pipe(
            waitUntil("a question about what is there now", ({ id }) => id !== other.request.id),
          );
          expect(shown.ask).toMatchObject({
            action: { does: "throw away a passport", detail: "Throws away a passport" },
            pictures: [{ name: "inside.png", mark: "a passport", file: null }],
          });
          yield* requests.answer(shown.id, ONCE);
          expect(resultOf(yield* quiet(other.id, 0))?.text).toBe("threw away a passport");
        }),
      );
    }),
  );

  it.effect("goes by what policies say of it, each thing by itself", () =>
    onServer(
      Effect.gen(function* () {
        yield* allowing(["allow"], ["never", "precious vase"]);
        const { id } = yield* thread();
        const seen = [yield* dropped(id, "precious bowl"), yield* dropped(id, "precious bowl", "precious vase")];
        expect(seen[0]).toBe("dropped precious bowl");
        expect(seen[1]).toContain("do not allow this (shelf.drop on precious vase)");
      }),
    ),
  );

  it.effect("asks about all of it where a program outside has a hand in it, whatever is allowed", () =>
    onServer(
      Effect.gen(function* () {
        yield* allowing(["allow"]);
        const here = yield* thread();
        const who = yield* reaching([here]);
        yield* write(who, here.id, drop("cup"));
        const request = yield* asked(here);
        yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
        const seen = { who, request, result: resultOf(yield* settled(here.id, 0)) };
        expect(seen.request).toMatchObject({
          ask: { action: { kind: "shelf.drop", target: "cup" } },
          programs: [seen.who.name],
        });
        expect(seen.result).toMatchObject({ isError: true });
      }),
    ),
  );

  it.effect("runs a call again that may have been done, where the tool says that this does nothing twice", () =>
    Effect.gen(function* () {
      const { id } = yield* onServer(
        Effect.gen(function* () {
          yield* allowing();
          const here = yield* thread();
          yield* start(here.id, drop("precious vase"));
          yield* asked(here);
          yield* (yield* SentCalls).sent({ threadId: here.id, callId: CallId.make("c") });
          return here;
        }),
      );
      yield* restart({ plugins });
      const text = yield* onServer(
        Effect.gen(function* () {
          yield* (yield* Requests).answer((yield* asked({ id })).id, ONCE);
          yield* quiet(id, 0);
          return resultOf(yield* (yield* Threads).itemsAfter(id, 0))?.text;
        }),
      );
      expect(text).toBe("dropped precious vase");
    }),
  );

  it.effect("tells the app what its tools do while the plugin runs, and lets none ask in another name", () =>
    onServer(
      Effect.gen(function* () {
        const on = yield* infoOf("shelf");
        yield* turn(false);
        const off = yield* infoOf("shelf");
        yield* turn(true);
        const seen = {
          on: on?.actions,
          off: off?.actions,
          borrowing: (yield* infoOf("borrowing"))?.state,
          read: (yield* infoOf("read"))?.state,
        };
        expect(seen.on).toEqual([{ kind: "shelf.drop", does: "drop from the shelf" }]);
        expect(seen.off).toEqual([]);
        expect(seen.borrowing).toEqual({
          _tag: "Broken",
          detail: "What borrowing/drop is about to do is not named by borrowing",
        });
        expect(seen.read).toEqual({ _tag: "Broken", detail: "Loft has a tool called read_thread itself" });
      }),
    ),
  );
});
