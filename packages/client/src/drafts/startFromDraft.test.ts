import { expect, it } from "@effect/vitest";
import { ModelId } from "@loft/domain/Model";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type { StartThread, Thread } from "@loft/domain/Thread";
import { ServerAway } from "@loft/plugin/client/ask";
import { draftAt } from "@loft/plugin/host/viewValues";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";

import { runIn } from "#/connection/place.ts";
import { startFromDraft } from "#/drafts/startFromDraft.ts";
import { leaveThreadDraft, MESSAGE, threadDraft, threadDraftsOf } from "#/drafts/threadDrafts.ts";
import { sentHere } from "#/message/sent.ts";
import { draftStore, written } from "../testing/draftStore.ts";
import { threadOf } from "@loft/domain/testing/threads";
import { makeDevice, placeOf } from "../testing/place.ts";

const device = makeDevice();
runIn(placeOf({ device }));

const model = ModelId.make("demo/echo");

/** One with a message in it that has just left the field, and what lists show of it. */
const begun = (id: string, text = "Compare them") => {
  const store = draftStore();
  const parts = threadDraft(store, id, { at: null, isBeside: false });
  const write = (now: string | undefined) => {
    parts.set(draftAt(MESSAGE), now === undefined ? undefined : { ...written(now) });
  };
  write(text);
  write(undefined);
  const rows = () =>
    threadDraftsOf(store)
      .getState()
      .map(({ title, isStarting, isStarted }) => ({ title, isStarting, isStarted }));
  return { store, write, rows };
};
const wanted = (text: string): StartThread => ({
  place: { projectId: ProjectId.make("tides") },
  model,
  effort: null,
  message: { text, attachmentIds: [] },
});
/** Starts it, and tells by which identities the server was asked. */
const starting = (store: ReturnType<typeof draftStore>, id: string, text = "Compare them") => {
  const asked: Array<string> = [];
  return {
    asked,
    go: (
      start: Effect.Effect<Thread, Reason>,
      handOver: Effect.Effect<void> = Effect.void,
      onLeave: () => void = () => undefined,
    ) =>
      startFromDraft(store, id, {
        left: written(text),
        wanted: wanted(text),
        start: ({ newId }) => {
          asked.push(newId);
          return start;
        },
        onLeave,
        handOver: () => handOver,
      }),
  };
};
const away = Effect.fail(new ServerAway({ cause: "lost" }));

it.effect("keeps the row of a draft while its thread is started, and has none once there is one", () =>
  Effect.gen(function* () {
    const { store, rows } = begun("one");
    const seen: Array<unknown> = [];
    const look = () => seen.push(rows());
    yield* starting(store, "one").go(
      Effect.sync(() => {
        look();
        leaveThreadDraft(store, "one");
        look();
        return threadOf("one");
      }),
      Effect.sync(look),
      look,
    );
    look();
    const row = { title: "Compare them", isStarting: true, isStarted: false };
    expect(seen).toEqual([[row], [row], [row], [{ ...row, isStarting: false, isStarted: true }], []]);
  }),
);

it.effect("has the message in the thread before anybody is shown that", () =>
  Effect.gen(function* () {
    const { store } = begun("shown");
    const texts: Array<string> = [];
    yield* starting(store, "shown").go(
      Effect.succeed(threadOf("shown")),
      Effect.sync(() => {
        texts.push(...sentHere.to(ThreadId.make("shown")).map(({ text }) => text));
      }),
    );
    expect(texts).toEqual(["Compare them"]);
  }),
);

it.effect("leaves the draft with what was written since where no thread was started", () =>
  Effect.gen(function* () {
    const { store, write, rows } = begun("refused");
    const why = yield* starting(store, "refused")
      .go(
        Effect.suspend(() => {
          write("And these");
          return Effect.fail({ message: "no model" });
        }),
      )
      .pipe(Effect.flip);
    expect(why.message).toBe("no model");
    expect(rows()).toEqual([{ title: "And these", isStarting: false, isStarted: false }]);
  }),
);

it.effect("is the same thread when it is sent again as it was, and nobody knows whether it arrived", () =>
  Effect.gen(function* () {
    const { store } = begun("again");
    const { asked, go } = starting(store, "again");
    expect((yield* Effect.flip(go(away))).message).toContain("isn't responding");
    yield* go(Effect.succeed(threadOf("again")));
    expect(asked).toHaveLength(2);
    expect(new Set(asked).size).toBe(1);
  }),
);

it.effect("has no draft any more once there is a thread, also if that could not be shown", () =>
  Effect.gen(function* () {
    const { store, rows } = begun("unseen");
    const ended = yield* Effect.exit(
      starting(store, "unseen").go(Effect.succeed(threadOf("unseen")), Effect.die("no page")),
    );
    expect(Exit.isFailure(ended)).toBe(true);
    expect(rows()).toEqual([]);
  }),
);

it.effect("is on the device until there is an answer, whichever that is", () =>
  Effect.gen(function* () {
    const { store } = begun("kept");
    const texts: Array<string | null> = [];
    yield* starting(store, "kept", "Oil the winch").go(
      Effect.sync(() => {
        texts.push(...device.keys().map((key) => device.get(key)));
        return threadOf("kept");
      }),
    );
    expect(texts).toEqual([expect.stringContaining("Oil the winch")]);
    expect(device.keys()).toEqual([]);
    yield* Effect.flip(starting(store, "kept").go(away));
    expect(device.keys()).toEqual([]);
  }),
);

it.effect("stays on the device where it was interrupted, as nobody knows whether there is a thread", () =>
  Effect.gen(function* () {
    const { store } = begun("interrupted");
    const starts = yield* starting(store, "interrupted")
      .go(Effect.never)
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* Fiber.interrupt(starts);
    expect(device.keys()).toHaveLength(1);
  }),
);
