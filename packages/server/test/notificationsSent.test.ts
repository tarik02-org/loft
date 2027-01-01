import { CallId } from "@loft/domain/CallId";
import { DeviceId } from "@loft/domain/Notification";
import { PluginId } from "@loft/domain/Plugin";
import { RequestId } from "@loft/domain/Request";
import type { Ask, Request } from "@loft/domain/Request";
import type { Thread } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { NotificationChannel } from "@loft/plugin/server/NotificationChannels";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { makeNotificationsHere } from "./support/kits/notificationsHere.ts";

// What a person is told of threads, when and how often, as `docs/internals/services.md` has it, without a server. What
// is worth telling is in `telling.test.ts`, what the tables promise in `notificationStore.test.ts`.

const VISIT: Ask = { _tag: "Visit", from: "tests", message: "Sign in", url: "https://example.com/" };
const asks = ({ id }: Thread, name: string): Request => ({
  id: RequestId.make(name),
  threadId: id,
  callId: CallId.make(name),
  ask: VISIT,
  answer: null,
  createdAt: 0,
});
/** A command that asks for a password. */
const TYPED = { callId: CallId.make("call"), tool: "bash", needsPerson: true } as const;
const LIMIT = { _tag: "Limit", name: "A limit", since: 0 } as const;

const plain = (text = "") => text.replaceAll("-", "");

/** A server, and a phone that it tells. */
const desk = Effect.gen(function* () {
  const here = yield* makeNotificationsHere;
  const server = yield* here.start();
  yield* here.add(server, "phone");
  /** What was told and holds. */
  const told = Effect.map(server.told, (all) => all.map(({ threadId }) => threadId));
  return { here, server, told };
});

it.effect("reach the browsers that listen, and tell nobody on the way what they are about", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    yield* here.add(server, "gone");
    here.answers.set("gone", 410);
    const { id } = yield* here.thread("The password of the cellar is 1234");
    const [message] = yield* here.arrived(1);
    expect(message).toMatchObject({ tag: id, title: "The password of the cellar is 1234", body: "Finished" });
    expect(message).toMatchObject({ path: `/threads/${id}`, isQuiet: false });
    const sent = here.received.find(({ to }) => to === "phone");
    expect(sent?.headers).toMatchObject({ "content-encoding": "aes128gcm", urgency: "normal" });
    expect(sent?.headers["topic"]).toMatch(/^[\w-]{1,32}$/);
    expect(plain(JSON.stringify(sent?.headers))).not.toContain(plain(id));
    expect(plain(id)).not.toContain(plain(sent?.headers["topic"]));
    expect(sent?.proof).toMatchObject({ aud: here.origin, sub: "https://loft.example" });
    // It is old after that.
    expect(Number(sent?.headers["ttl"])).toBeLessThanOrEqual(6 * 60 * 60);
    const left = yield* server.devices(undefined).pipe(waitUntil("one browser", (all) => all.length === 1));
    expect(left.map(({ userAgent }) => userAgent)).toEqual(["phone"]);
  }),
);

it.effect("mute one thread and its subagent for a minute, but not the thread beside it", () =>
  Effect.gen(function* () {
    const { here, told } = yield* desk;
    const one = yield* here.thread("The cellar");
    const two = yield* here.thread("The attic");
    const helper = yield* here.thread("The steps");
    const settings = { settings: { isQuiet: true }, until: (yield* Clock.currentTimeMillis) + 60_000 };
    const parent = { threadId: one.id, callId: CallId.make("steps") };

    yield* here.becomes(one, { thread: { ...one, settings } });
    yield* here.becomes(two, { thread: { ...two, projectId: one.projectId } });
    yield* here.becomes(helper, { thread: { ...helper, projectId: one.projectId, parent, state: "failed" } });
    yield* here.arrived(1);
    expect(yield* told).toEqual([two.id]);

    yield* here.later("1 minute");
    yield* here.goesOn(one, 3);
    yield* here.becomes(helper, { requests: [asks(helper, "help")] });
    expect((yield* here.arrived(3)).map(({ tag }) => tag).toSorted()).toEqual([one.id, two.id, helper.id].toSorted());
  }),
);

it.effect("tell what is of no thread on every browser and channel that is on", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    yield* here.add(server, "gone");
    here.answers.set("gone", 410);
    const heard: Array<string> = [];
    const channel = (name: string): NotificationChannel => ({
      name,
      title: name,
      isReady: Effect.succeed(true),
      tell: ({ title, url }) => Effect.sync(() => void heard.push(`${name} ${title} ${url}`)),
      takeBack: () => Effect.void,
    });
    const chats = PluginId.make("chats");
    yield* here.addChannel(chats, channel("on"));
    yield* here.addChannel(chats, channel("off"));
    yield* here.turnOnChannel(chats, "on");
    yield* server.tell({
      id: "one",
      tag: "room:1",
      title: "nimbus",
      body: "Its disk is almost full",
      path: "/environments",
    });
    const [message] = yield* here.arrived(1);
    expect(message).toMatchObject({ tag: "room:1", title: "nimbus", path: "/environments", isQuiet: false });
    expect(heard).toEqual(["on nimbus https://loft.example/environments"]);
  }),
);

it.effect("come once, with two servers side by side", () =>
  Effect.gen(function* () {
    const { here } = yield* desk;
    yield* here.start();
    const ids = [(yield* here.thread("One")).id, (yield* here.thread("Two")).id];
    yield* here.arrived(2);
    yield* here.later("1 minute");
    ids.push((yield* here.thread("Three")).id);
    expect((yield* here.arrived(3)).map(({ tag }) => tag).toSorted()).toEqual(ids.toSorted());
  }),
);

it.effect("tell once what a plugin wants the person for, until somebody writes in the thread", () =>
  Effect.gen(function* () {
    const { here, told } = yield* desk;
    const want = { id: "sea:tide", says: "Reported a problem that blocks it", since: 5 };
    const thread = yield* here.thread("The cellar", { state: "running", wants: [want] });
    expect(yield* here.arrived(1)).toMatchObject([{ tag: thread.id, body: "Reported a problem that blocks it" }]);
    yield* here.later("2 minutes");
    // Its turn ends, which says no more than that.
    yield* here.becomes(thread, { state: "idle" });
    yield* here.later("2 minutes");
    const begun = { position: 2, createdAt: 9, content: { _tag: "User", text: "Go on" } } as const;
    yield* here.becomes(thread, { begun, heard: [begun] });
    expect(yield* here.arrived(2)).toMatchObject([{}, { body: "Finished" }]);
    yield* here.becomes(thread, { state: "running", wants: [], lastTurn: undefined });
    yield* told.pipe(
      here.passing("2 seconds"),
      waitUntil("nothing to hold", (all) => all.length === 0),
    );
  }),
);

it.effect("say what is so once the push service takes them, and not what was", () =>
  Effect.gen(function* () {
    const { here } = yield* desk;
    here.answers.set("phone", 503);
    const thread = yield* here.thread("The cellar", { state: "running" });
    yield* here.becomes(thread, { requests: [asks(thread, "one")] });
    expect(yield* here.tried(1)).toMatchObject([{ tag: thread.id, body: "Asks you to open a page" }]);
    yield* here.becomes(thread, { state: "idle", requests: [] });
    here.answers.delete("phone");
    expect(yield* here.arrived(1)).toMatchObject([{ tag: thread.id, body: "Finished" }]);
  }),
);

it.effect("are not sent any more once they do not hold, also where that is not noted yet", () =>
  Effect.gen(function* () {
    const { here } = yield* desk;
    here.answers.set("phone", 503);
    const thread = yield* here.thread("The cellar");
    yield* here.tried(1);
    here.answers.delete("phone");
    yield* here.set({ notifications: { done: false } });
    yield* here.later("1 minute");
    const { id } = yield* here.thread("The attic", { state: "failed" });
    expect((yield* here.arrived(1)).map(({ tag }) => tag)).toEqual([id]);
    expect(thread.id).not.toBe(id);
  }),
);

it.effect("name no thread any more once the person has turned that off, also with a try that comes late", () =>
  Effect.gen(function* () {
    const { here } = yield* desk;
    here.answers.set("phone", 503);
    const { id } = yield* here.thread("The password of the cellar is 1234");
    yield* here.tried(1);
    yield* here.set({ notifications: { names: false } });
    here.answers.delete("phone");
    expect(yield* here.arrived(1)).toMatchObject([{ tag: id, title: "Loft", body: "Loft needs you" }]);
  }),
);

it.effect("say that a command waits for what the person types, until they have, and then that all is done", () =>
  Effect.gen(function* () {
    const { here, told } = yield* desk;
    const thread = yield* here.thread("The cellar", { state: "running" });
    yield* here.becomes(thread, { thread: { ...thread, state: "running", leftCalls: [TYPED] } });
    expect(yield* here.arrived(1)).toMatchObject([{ tag: thread.id, body: "Waiting for your input" }]);
    yield* here.becomes(thread, { thread: { ...thread, state: "running", leftCalls: [] } });
    yield* told.pipe(
      here.passing("500 millis"),
      waitUntil("what was told to be over", (all) => all.length === 0),
    );
    yield* here.becomes(thread, { state: "idle" });
    expect((yield* here.arrived(2)).at(-1)).toMatchObject({ tag: thread.id, body: "Finished" });
  }),
);

it.effect("say again that a thread failed that was to go on after a limit, and did not", () =>
  Effect.gen(function* () {
    const { here, told } = yield* desk;
    const thread = yield* here.thread("The cellar", { state: "failed" });
    yield* here.arrived(1);
    yield* here.becomes(thread, { waits: [LIMIT] });
    yield* here.later("2 minutes");
    expect(yield* told).toEqual([]);
    yield* here.becomes(thread, { waits: [] });
    expect((yield* here.arrived(2)).map(({ tag, body }) => [tag, body])).toEqual([
      [thread.id, "Failed"],
      [thread.id, "Failed"],
    ]);
  }),
);

it.effect("tell of many threads as one, which makes a sound only once", () =>
  Effect.gen(function* () {
    const { here } = yield* desk;
    yield* Effect.forEach(["1", "2", "3", "4", "5", "6", "7", "8"], (title) => here.thread(title));
    const alone = yield* here.arrived(8);
    yield* here.thread("The ninth");
    yield* here.arrived(9);
    yield* here.thread("The tenth");
    expect(new Set(alone.map(({ tag }) => tag)).size).toBe(8);
    expect((yield* here.arrived(10)).slice(8)).toMatchObject([
      { tag: "many", title: "Loft", body: "9 threads need you", path: "/", isQuiet: false },
      { tag: "many", title: "Loft", body: "10 threads need you", path: "/", isQuiet: true },
    ]);
    // Ten minutes later one is on its own again.
    yield* here.later("11 minutes");
    const { id } = yield* here.thread("The next day");
    expect((yield* here.arrived(11)).at(-1)).toMatchObject({ tag: id, isQuiet: false });
  }),
);

it.effect("tell nobody of what somebody has seen, and take back what was told, until there is something new", () =>
  Effect.gen(function* () {
    const { here, server, told } = yield* desk;
    const thread = yield* here.thread("The cellar");
    yield* server.seen([thread.id]);
    yield* here.later("2 minutes");
    // It changes, and is still what they have seen.
    yield* here.becomes(thread, {});
    yield* here.later("2 minutes");
    expect(here.received).toEqual([]);
    yield* here.goesOn(thread, 3);
    yield* here.arrived(1);
    expect(yield* told).toEqual([thread.id]);
    yield* server.seen([thread.id]);
    expect(yield* told).toEqual([]);
  }),
);

it.effect("wait two minutes for somebody who may see it, and are told then", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    const { id } = yield* here.thread("The cellar");
    yield* server.inSight([id]);
    yield* here.later("100 seconds");
    const before = here.received.length;
    yield* here.later("30 seconds");
    expect(before).toBe(0);
    expect(yield* here.arrived(1)).toMatchObject([{ tag: id }]);
  }),
);

it.effect("come at most once a minute of a thread, and say then what is so", () =>
  Effect.gen(function* () {
    const { here, told } = yield* desk;
    const thread = yield* here.thread("The cellar", { state: "failed" });
    yield* here.arrived(1);
    yield* here.goesOn(thread, 3);
    yield* here.becomes(thread, { state: "idle" });
    yield* here.later("30 seconds");
    const early = { tried: here.received.length, told: yield* told };
    const [, second] = yield* here.arrived(2);
    // What was told first does not hold any more, and is taken away at once.
    expect(early).toEqual({ tried: 1, told: [] });
    expect(second).toMatchObject({ body: "Finished" });
    expect(yield* Clock.currentTimeMillis).toBeGreaterThanOrEqual(60_000);
  }),
);

it.effect("say nothing again of several questions once one of them is answered, and tell of a new one", () =>
  Effect.gen(function* () {
    const { here } = yield* desk;
    const thread = yield* here.thread("The cellar", { state: "running" });
    const [one, two, three] = [asks(thread, "one"), asks(thread, "two"), asks(thread, "three")];
    yield* here.becomes(thread, { requests: [one, two] });
    yield* here.arrived(1);
    yield* here.becomes(thread, { requests: [two] });
    yield* here.later("2 minutes");
    expect(here.received).toHaveLength(1);
    expect(here.received[0]?.headers).toMatchObject({ urgency: "high", ttl: String(24 * 60 * 60) });
    yield* here.becomes(thread, { requests: [two, three] });
    yield* here.arrived(2);
  }),
);

it.effect("reach the person where one thread cannot be read, which is not looked at for ever", () =>
  Effect.gen(function* () {
    const { here } = yield* desk;
    const begun = yield* Clock.currentTimeMillis;
    yield* here.thread("Broken", { isBroken: true });
    const { id } = yield* here.thread("The cellar");
    expect((yield* here.arrived(1)).map(({ tag }) => tag)).toEqual([id]);
    // In the same round: after one that breaks as a whole, there is a pause.
    expect((yield* Clock.currentTimeMillis) - begun).toBeLessThan(8000);
    yield* here.later("10 seconds");
    expect((yield* here.store.all).notices).toEqual([]);
  }),
);

it.effect("are tried again after five seconds, then twice as long each time, by whichever server is there", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    here.answers.set("phone", 503);
    yield* here.thread("The cellar");
    const triedAt = (count: number) => Effect.andThen(here.tried(count), Clock.currentTimeMillis);
    const first = yield* triedAt(1);
    const second = yield* triedAt(2);
    yield* server.stop;
    yield* here.start();
    const third = yield* triedAt(3);
    const pauses = [second - first, third - second];
    expect(pauses[0]).toBeGreaterThanOrEqual(5000);
    expect(pauses[0]).toBeLessThan(8000);
    expect(pauses[1]).toBeGreaterThanOrEqual(10_000);
    expect(pauses[1]).toBeLessThan(15_000);
  }),
);

it.effect("are old after six hours, but for what somebody is asked", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    here.answers.set("phone", 503);
    yield* here.thread("The cellar");
    const asking = yield* here.thread("The attic", { state: "running" });
    yield* here.becomes(asking, { requests: [asks(asking, "one")] });
    yield* here.tried(2);
    // With no server meanwhile: a try from before they are old may arrive after that.
    yield* server.stop;
    yield* here.passing("7 hours")(Effect.void);
    here.answers.delete("phone");
    yield* here.start();
    yield* here.store.untilSending.pipe(
      Effect.tap((wait = 0) => here.passing(wait)(Effect.void)),
      waitUntil("all to be sent or given up", (wait) => wait === undefined),
    );
    expect(yield* here.arrived(1)).toMatchObject([{ tag: asking.id }]);
  }),
);

it.effect("are not tried again where they are refused, and the browser stays", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    here.answers.set("phone", 413);
    yield* here.thread("The cellar");
    yield* here.tried(1);
    yield* here.later("2 minutes");
    expect(here.received).toHaveLength(1);
    expect(yield* server.devices(undefined)).toMatchObject([{ userAgent: "phone", toldAt: null }]);
  }),
);

it.effect("can be tried, and say what the push service made of that", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    const [device] = yield* server.devices(undefined);
    const attempt = Effect.flatMap(Effect.fromNullishOr(device), ({ id }) => server.try(id));
    yield* attempt;
    expect(here.received).toMatchObject([{ to: "phone", message: { tag: "trial", body: "Notifications work here" } }]);
    expect(yield* server.devices(undefined)).toMatchObject([{ toldAt: expect.any(Number) }]);
    here.answers.set("phone", 413);
    expect(yield* Effect.flip(attempt)).toMatchObject({ detail: expect.stringContaining("(status 413)") });
    here.answers.set("phone", 500);
    expect(yield* Effect.flip(attempt)).toMatchObject({
      detail: expect.stringContaining("isn't accepting notifications right now"),
    });
    here.answers.set("phone", 410);
    expect(yield* Effect.flip(attempt)).toMatchObject({
      detail: expect.stringContaining("Turn them on again in that browser"),
    });
    expect(yield* server.devices(undefined)).toEqual([]);
    expect(yield* Effect.flip(server.try(DeviceId.make("nobody")))).toMatchObject({ _tag: "NotFound" });
  }),
);

it.effect("go to no address in the network of the server, or that is none of a push service", () =>
  Effect.gen(function* () {
    const { here, server } = yield* desk;
    for (const more of [
      { endpoint: "http://push.example/1" },
      { endpoint: "https://10.0.0.1/1" },
      { endpoint: "https://[::1]/1" },
      { endpoint: "nowhere" },
      { p256dh: "short" },
      { auth: "short" },
    ]) {
      expect(yield* Effect.flip(here.add(server, "other", more))).toMatchObject({ reason: { _tag: "Invalid" } });
    }
    expect(yield* here.add(server, "other", { endpoint: "https://push.example/1" })).toBe(true);
    expect((yield* server.devices(undefined)).map(({ userAgent }) => userAgent).toSorted()).toEqual(["other", "phone"]);
  }),
);

it.effect(
  "come from one key of all servers, which is made anew where it does not open, for browsers that ask anew",
  () =>
    Effect.gen(function* () {
      const { here, server } = yield* desk;
      const key = yield* server.key;
      const same = yield* (yield* here.start()).key;
      const other = yield* here.start(yield* here.makeSecrets);
      const anew = yield* other.key;
      expect(same).toBe(key);
      expect(anew).not.toBe(key);
      expect(yield* other.key).toBe(anew);
      expect(yield* other.devices(undefined)).toEqual([]);
    }),
);
