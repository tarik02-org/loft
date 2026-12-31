// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { makeDelivery } from "../src/agent/delivery.ts";
import type { Delivery } from "../src/agent/delivery.ts";
import { UNDECODABLE_IMAGE_NOTE } from "../src/history/render/attachments.ts";
import { NOTHING_TOLD } from "./support/nothingTold.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import type { NewMessage } from "../src/threads/Threads.ts";
import { attach, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { PIXEL } from "./support/plain.ts";

type Session = Parameters<Delivery["deliver"]>[1];

const user = (text: string): NewMessage => ({ source: "user", text, attachmentIds: [] });

/** Nobody stops the agent. */
const goesOn = () => false;

/** A session that does nothing but note what is done with it, and what it is told beside its messages. */
const played = (options: {
  readonly steer?: boolean;
  readonly configured?: "now" | "later";
  readonly beside?: { readonly missed?: string; readonly equipment?: string; readonly context?: string };
  readonly untold?: string;
}) => {
  const { steer = true, configured = "now", beside = {}, untold } = options;
  const done: Array<string> = [];
  const texts: Array<string> = [];
  const submitted: Array<Parameters<Session["submit"]>[0]> = [];
  const note = (what: string) =>
    Effect.sync(() => {
      done.push(what);
    });
  const said = (text: string | undefined) => (text === undefined ? undefined : { text, told: note(`told ${text}`) });
  const session: Session = {
    engine: { can: { steer } },
    calls: { heard: () => note("heard") },
    configure: () => Effect.succeed(configured),
    choose: () => Effect.void,
    equip: Effect.succeed({
      equipment: NOTHING_TOLD,
      unlisted: "",
      memory: "",
      contributed: [],
      news: Effect.succeed(beside.equipment),
    }),
    recovery: Effect.void,
    called: () => Effect.undefined,
    missed: Effect.succeed(said(beside.missed)),
    untold: Effect.succeed(said(untold)),
    settled: note("settled"),
    sumUpFirst: note("summed up"),
    givenBack: new Set(),
    submit: (message) =>
      Effect.sync(() => {
        done.push("submitted");
        texts.push(message.text);
        submitted.push(message);
      }),
    context: {
      instructed: () => Effect.void,
      news: () => Effect.succeed({ text: beside.context, told: note(`told ${beside.context ?? "nothing"}`) }),
    },
  };
  return { session, done, texts, submitted };
};

/** Hands messages over to a session, and answers with how many still wait. Nobody else runs the thread meanwhile. */
const handOver = Effect.fnUntraced(function* (session: Session, ...messages: ReadonlyArray<NewMessage>) {
  const threads = yield* Threads;
  const { id }: Pick<Thread.Thread, "id"> = yield* thread();
  for (const message of messages) {
    yield* threads.enqueue(id, message);
    yield* threads.hold(id);
    yield* threads.setState(id, "idle");
  }
  const { deliver } = yield* makeDelivery();
  const isStale = yield* deliver(id, session, goesOn);
  return { isStale, waiting: (yield* threads.pending(id)).length };
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "tells what came before a message ahead of it, and all else behind it, and notes it as told only then",
    () =>
      Effect.gen(function* () {
        const { session, done, texts } = played({
          beside: { missed: "MISSED", equipment: "EQUIPMENT", context: "CONTEXT" },
          untold: "NEWS",
        });
        expect(yield* handOver(session, user("the message itself"))).toEqual({ isStale: false, waiting: 0 });
        const [text = ""] = texts;
        const places = ["MISSED", "the message itself", "EQUIPMENT", "CONTEXT", "NEWS"].map((part) =>
          text.indexOf(part),
        );
        expect(places).not.toContain(-1);
        expect(places).toEqual(places.toSorted((one, other) => one - other));
        // A person's message is heard by the calls that go on once the engine has it, and no sooner.
        expect(done.slice(0, 2)).toEqual(["submitted", "heard"]);
        expect(done.slice(2).toSorted()).toEqual(["told CONTEXT", "told MISSED", "told NEWS"]);
      }),
  );

  it.effect("waits for the end of a turn before each message, with an engine that takes none meanwhile", () =>
    Effect.gen(function* () {
      const { session, done } = played({ steer: false });
      yield* handOver(session, user("one"), user("two"));
      expect(done.filter((what) => !what.startsWith("told"))).toEqual(["settled", "submitted", "settled", "submitted"]);
    }),
  );

  it.effect("does not ask an agent for what it has been told already, and forgets that it was to be woken for it", () =>
    Effect.gen(function* () {
      const [nothing, something] = [played({}), played({ untold: "NEWS" })];
      const wake: NewMessage = { source: "event", happenings: [], ceiling: null, begins: true };
      expect(yield* handOver(nothing.session, wake)).toEqual({ isStale: false, waiting: 0 });
      expect(nothing.texts).toEqual([]);
      yield* handOver(something.session, wake);
      expect(something.texts).toEqual(["NEWS"]);
    }),
  );

  it.effect.each([
    ["a message", {}, "submitted"],
    ["a message to be summed up before", { sumUpFirst: true }, "summed up"],
  ] as const)("does nothing more with %s that it read before a person stopped the agent", ([_name, more, what]) =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const { deliver } = yield* makeDelivery();
      const { id } = yield* thread();
      yield* threads.enqueue(id, { ...user("one"), ...more });
      yield* threads.hold(id);
      yield* threads.setState(id, "idle");
      const [first, second] = [played({}), played({})];
      let looks = 0;
      // As late as it can be: the last look comes right before it is done.
      yield* deliver(id, first.session, () => {
        looks += 1;
        return first.done.length === 0 && looks > 1;
      });
      const waiting = (yield* threads.pending(id)).length;
      yield* deliver(id, second.session, goesOn);
      expect(first.done).toEqual([]);
      expect(waiting).toBe(1);
      expect(second.done).toContain(what);
    }),
  );

  it.effect("hands nothing over to a session that has to be opened again first", () =>
    Effect.gen(function* () {
      const { session, done } = played({ configured: "later" });
      expect(yield* handOver(session, user("one"), user("two"))).toEqual({ isStale: true, waiting: 2 });
      expect(done).toEqual([]);
    }),
  );

  it.effect("has an agent work by what was set while calls of an earlier process still went on", () =>
    Effect.gen(function* () {
      const { session } = played({});
      const told: Array<string> = [];
      const { id, projectId } = yield* thread();
      const settled = (yield* Projects).configure(projectId, { instructions: "Answer in rhymes." });
      const { prepare } = yield* makeDelivery();
      yield* prepare(id, {
        ...session,
        recovery: Effect.asVoid(Effect.orDie(settled)),
        configure: ({ instructions }) =>
          Effect.sync(() => {
            told.push(instructions);
            return "now" as const;
          }),
      });
      expect(told).toEqual([expect.stringContaining("Answer in rhymes.")]);
    }),
  );

  it.effect("does not hand over a message by what was set before it, however close it comes behind another one", () =>
    Effect.gen(function* () {
      const seen: Array<readonly [string, boolean]> = [];
      const { id, projectId } = yield* thread();
      const [threads, projects] = [yield* Threads, yield* Projects];
      const { deliver } = yield* makeDelivery();
      const { session } = played({});
      /** Nobody else runs the thread meanwhile. */
      const write = Effect.fnUntraced(function* (text: string) {
        yield* threads.enqueue(id, user(text));
        yield* threads.hold(id);
        yield* threads.setState(id, "idle");
      });
      const changed = Effect.gen(function* () {
        yield* projects.configure(projectId, { instructions: "Answer in rhymes." });
        yield* write("after the change");
      });
      let isChanged = false;
      let instructions = "";
      const watched: Session = {
        ...session,
        // It is known by now what is set, and not yet asked which messages wait.
        configure: (settings) =>
          Effect.gen(function* () {
            instructions = settings.instructions;
            if (!isChanged) {
              isChanged = true;
              yield* Effect.orDie(changed);
            }
            return "now" as const;
          }),
        submit: ({ text }) =>
          Effect.sync(() => {
            seen.push([text, instructions.includes("Answer in rhymes.")]);
          }),
      };
      yield* write("before the change");
      const waiting: Array<number> = [];
      // As the run of each does.
      while (waiting.length < 2) {
        yield* deliver(id, watched, goesOn);
        waiting.push((yield* threads.pending(id)).length);
      }
      expect(seen).toEqual([
        [expect.stringContaining("before the change"), false],
        [expect.stringContaining("after the change"), true],
      ]);
      expect(waiting).toEqual([1, 0]);
    }),
  );

  it.effect("omits corrupt image attachments from prompt images and keeps them as plain files with a note", () =>
    Effect.gen(function* () {
      const { session, submitted } = played({});
      const rows = new Uint8Array(8 * (1 + 8 * 4));
      for (let index = 0; index < rows.length; index += 1) {
        rows[index] = index % 33 === 0 ? 0 : (index * 37) & 0xff;
      }
      const packed = yield* Effect.promise(() =>
        new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"))).bytes(),
      );
      const crc = (bytes: Uint8Array): number => {
        let sum = 0xff_ff_ff_ff;
        for (const byte of bytes) {
          sum ^= byte;
          for (let bit = 0; bit < 8; bit += 1) {
            sum = (sum >>> 1) ^ (sum & 1 ? 0xed_b8_83_20 : 0);
          }
        }
        return (sum ^ 0xff_ff_ff_ff) >>> 0;
      };
      const u32 = (...values: ReadonlyArray<number>) => {
        const view = new DataView(new ArrayBuffer(values.length * 4));
        values.forEach((value, index) => view.setUint32(index * 4, value));
        return new Uint8Array(view.buffer);
      };
      const chunk = (type: string, data: Uint8Array) => {
        const named = Buffer.concat([new TextEncoder().encode(type), data]);
        return Buffer.concat([u32(data.length), named, u32(crc(named))]);
      };
      const corrupt8x8 = new Uint8Array(
        Buffer.concat([
          Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
          chunk("IHDR", Buffer.concat([u32(8, 8), Uint8Array.of(8, 6, 0, 0, 0)])),
          chunk("IDAT", packed.subarray(0, 6)),
          chunk("IEND", new Uint8Array()),
        ]),
      );
      const corrupt = yield* attach("corrupt.png", corrupt8x8, "image/png");
      const valid = yield* attach("pixel.png", PIXEL, "image/png");
      yield* handOver(session, { source: "user", text: "check these", attachmentIds: [corrupt.id, valid.id] });
      expect(submitted).toHaveLength(1);
      expect(submitted[0]?.images).toEqual([{ mimeType: "image/png", bytes: PIXEL }]);
      expect(submitted[0]?.text).toContain("/attachments/corrupt.png");
      expect(submitted[0]?.text).toContain(UNDECODABLE_IMAGE_NOTE);
      expect(submitted[0]?.text).toContain("/attachments/pixel.png");
    }),
  );
});
