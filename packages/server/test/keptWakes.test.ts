import type { Happening, ThreadId } from "@loft/domain/Thread";
import { SubscriptionId } from "@loft/domain/Subscription";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeThreadsHere } from "./support/kits/threadsHere.ts";

// What does not wake a thread that is settled or in a settled project, and what becomes of it. How often others are woken is
// in `wakes.test.ts`.

const desk = Effect.gen(function* () {
  const here = yield* makeThreadsHere;
  const projectId = yield* here.project;
  const [one, two] = [yield* here.thread({ projectId }), yield* here.thread()];
  const server = yield* here.server;
  const happens = Effect.fnUntraced(function* (id: ThreadId, happening: Happening, key: string) {
    const subscriptionId = happening._tag === "Emitted" ? null : SubscriptionId.make("a-subscription");
    yield* here.happenings.add({
      threadId: id,
      key,
      same: key,
      happening,
      subscriptionId,
      isTold: false,
      ceiling: null,
    });
    yield* server.lookAgain;
  });
  return { ...here, projectId, server, one, two, happens };
});
type Desk = Effect.Success<typeof desk>;

const event: Happening = {
  _tag: "Event",
  server: "tracker",
  event: "issue.opened",
  notes: ["Look at it"],
  at: "now",
  data: "{}",
  cut: false,
  file: null,
};
const stateOf = ({ server }: Desk, id: ThreadId) => Effect.map(server.threads.get(id), ({ state }) => state);
const atWork = (here: Desk, id: ThreadId) =>
  stateOf(here, id).pipe(
    passing("1 second"),
    waitUntil(`thread ${id} at work`, (state) => state === "running"),
  );
/** Another thread is woken later, so the first one would be by then. */
const isLeft = Effect.fnUntraced(function* (here: Desk, id: ThreadId) {
  yield* here.happens(here.two, event, crypto.randomUUID());
  yield* atWork(here, here.two);
  yield* here.server.takes(here.two);
  yield* here.server.rests(here.two);
  expect(yield* stateOf(here, id)).toBe("idle");
});

it.effect("keeps what happens for a thread in a settled project, and tells it once that is opened again", () =>
  Effect.gen(function* () {
    const here = yield* desk;
    yield* here.settle(here.projectId);
    yield* here.happens(here.one, event, "first");
    yield* isLeft(here, here.one);
    expect((yield* here.server.threads.get(here.one)).wakesAt).toBeUndefined();
    yield* here.settle(here.projectId, false);
    yield* atWork(here, here.one);
    expect(yield* here.server.takes(here.one)).toEqual(["Wake"]);
  }),
);

it.effect("begins no turn as a project is opened again in which nothing has happened", () =>
  Effect.gen(function* () {
    const here = yield* desk;
    yield* here.settle(here.projectId);
    yield* here.settle(here.projectId, false);
    yield* isLeft(here, here.one);
  }),
);

it.effect("tells a settled thread with the message that brings it back", () =>
  Effect.gen(function* () {
    const here = yield* desk;
    yield* here.server.threads.update(here.one, { settled: true });
    yield* here.happens(here.one, event, "first");
    yield* isLeft(here, here.one);
    yield* here.server.tell(here.two, here.one, "Are you there?");
    yield* atWork(here, here.one);
    expect(yield* here.server.takes(here.one)).toEqual(["Are you there?", "Wake"]);
  }),
);

it.effect("tells it what was kept in the turn that a person begins", () =>
  Effect.gen(function* () {
    const here = yield* desk;
    yield* here.settle(here.projectId);
    yield* here.happens(here.one, event, "first");
    yield* isLeft(here, here.one);
    yield* here.server.threads.enqueue(here.one, { source: "user", text: "Go on" });
    yield* here.putAwayChanges;
    yield* here.server.threads.pending(here.one).pipe(waitUntil("both", (all) => all.length === 2));
    expect(yield* here.server.takes(here.one)).toEqual(["Go on", "Wake"]);
  }),
);

it.effect("still wakes it for what a script of its own hands out, with all that was kept", () =>
  Effect.gen(function* () {
    const here = yield* desk;
    yield* here.settle(here.projectId);
    yield* here.happens(here.one, event, "first");
    yield* isLeft(here, here.one);
    yield* here.happens(here.one, { _tag: "Emitted", call: "a script", at: "now", text: "done" }, "second");
    yield* atWork(here, here.one);
    yield* here.server.takes(here.one);
    const told = here.itemsOf(here.one).flatMap(({ content }) => (content._tag === "Wake" ? content.happenings : []));
    expect(told.map(({ _tag }) => _tag)).toEqual(["Event", "Emitted"]);
  }),
);
