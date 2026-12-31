import { expect, layer } from "@effect/vitest";
import { ProjectId } from "@loft/domain/Project";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { DOOR, Portals } from "../src/server/Portals.ts";
import { PortalStore } from "../src/server/PortalStore.ts";
import {
  ASLEEP,
  craftOf,
  DOMAIN,
  inUse,
  isDeleted,
  PortalsHere,
  shown as crafts,
  STUDIO,
  wanted,
} from "./portalHost.ts";

const opened = Effect.fnUntraced(function* (more: Parameters<typeof wanted>[0] = {}) {
  const portals = yield* Portals;
  yield* Effect.orDie((yield* PortalStore).setDomain(DOMAIN));
  const portal = yield* portals.open(wanted(more));
  const stored = yield* Effect.flatMap(portals.at(portal.label), Effect.fromNullishOr);
  return { portals, portal, stored };
});

layer(PortalsHere)("portals", (it) => {
  it.effect("keep an environment in use on settle only while a portal leads there", () =>
    Effect.gen(function* () {
      const { portals, portal } = yield* opened({ target: { _tag: "Port", environmentId: ASLEEP.id, port: 5173 } });
      expect(yield* inUse).toContain(ASLEEP.id);
      yield* portals.close(portal.id);
      expect(yield* inUse).not.toContain(ASLEEP.id);
    }),
  );

  it.effect("cannot be opened without a domain", () =>
    Effect.gen(function* () {
      const portals = yield* Portals;
      yield* (yield* PortalStore).setDomain(null);
      const { message } = yield* Effect.flip(portals.open(wanted()));
      expect(message).toContain("no domain");
      expect(yield* portals.list).toEqual([]);
    }),
  );

  it.effect("have a name and a few letters below the domain, whatever they are called", () =>
    Effect.gen(function* () {
      const urls = yield* Effect.forEach(["Tide tables", "Припливи", "🌊"], (name) =>
        Effect.map(opened({ name }), ({ portal }) => portal.url),
      );
      expect(urls).toEqual([
        expect.stringMatching(/^https:\/\/tide-tables-[a-z]{5}\.pages\.example\/$/),
        expect.stringMatching(/^https:\/\/pryplyvy-[a-z]{5}\.pages\.example\/$/),
        expect.stringMatching(/^https:\/\/\S+-[a-z]{5}\.pages\.example\/$/),
      ]);
    }),
  );

  it.effect("lead only to environments of the project", () =>
    Effect.gen(function* () {
      const { portals } = yield* opened();
      const strange = ProjectId.make("5a0b9f0e-6d1c-4a51-9d0c-1f3a7b0c2d99");
      const { message } = yield* Effect.flip(portals.open(wanted({ projectId: strange })));
      expect(message).toBe("The project does not have this environment");
    }),
  );

  it.effect("lead nowhere while their project is deleted, and are there again with it", () =>
    Effect.gen(function* () {
      const { portals, portal } = yield* opened();
      const seen = Effect.gen(function* () {
        const isListed = (yield* portals.list).some(({ id }) => id === portal.id);
        return [isListed, (yield* portals.at(portal.label)) !== undefined];
      });
      isDeleted.now = true;
      const meanwhile = yield* Effect.ensuring(
        seen,
        Effect.sync(() => {
          isDeleted.now = false;
        }),
      );
      expect(meanwhile).toEqual([false, false]);
      expect(yield* seen).toEqual([true, true]);
    }),
  );

  it.effect("are opened once for a request that comes twice", () =>
    Effect.gen(function* () {
      const { portals } = yield* opened();
      const newId = crypto.randomUUID();
      const [one, two] = [yield* portals.open(wanted(), newId), yield* portals.open(wanted(), newId)];
      expect(two).toEqual(one);
    }),
  );

  it.effect("are over after their time, and stay without one", () =>
    Effect.gen(function* () {
      const { portals, portal: hour } = yield* opened({ lasts: "hour" });
      const { portal: week } = yield* opened({ lasts: "week" });
      const { portal: lasting } = yield* opened({ lasts: "closed" });
      const open = Effect.map(portals.list, (all) => {
        const ids = new Set(all.map(({ id }) => id));
        return [hour, week, lasting].map(({ id }) => ids.has(id));
      });
      yield* TestClock.adjust("59 minutes");
      const before = yield* open;
      yield* TestClock.adjust("1 minute");
      const after = [yield* open, yield* portals.at(hour.label)];
      yield* TestClock.adjust("7 days");
      expect([before, ...after, yield* open]).toEqual([
        [true, true, true],
        [false, true, true],
        undefined,
        [false, false, true],
      ]);
    }),
  );

  it.effect("take the secret of a link again and again, and nothing else", () =>
    Effect.gen(function* () {
      const { portals, portal, stored } = yield* opened({ audience: "link" });
      const secret = portal.url.split(DOOR)[1] ?? "";
      expect([yield* portals.admit(stored, secret), yield* portals.admit(stored, secret)]).toEqual([secret, secret]);
      expect(yield* portals.admit(stored, `${secret}0`)).toBeUndefined();
      expect([yield* portals.knows(stored, secret), yield* portals.knows(stored, "")]).toEqual([true, false]);
    }),
  );

  it.effect("let the person in by a word once, within a minute, and at no other portal", () =>
    Effect.gen(function* () {
      const { portals, portal, stored } = yield* opened();
      const other = yield* opened();
      const wordFor = Effect.fnUntraced(function* () {
        const way = new URL(yield* portals.enter(portal.label, "/tides?x=1&y=2"));
        expect(way.searchParams.get("to")).toBe("/tides?x=1&y=2");
        expect(way.host).toBe(new URL(portal.url).host);
        return way.pathname.slice(DOOR.length);
      });
      const word = yield* wordFor();
      expect(yield* portals.admit(other.stored, word)).toBeUndefined();
      const shown = (yield* portals.admit(stored, word)) ?? "";
      expect(yield* portals.knows(stored, shown)).toBe(true);
      expect(yield* portals.knows(other.stored, shown)).toBe(false);
      expect(yield* portals.admit(stored, word)).toBeUndefined();
      const late = yield* wordFor();
      yield* TestClock.adjust("1 minute");
      expect(yield* portals.admit(stored, late)).toBeUndefined();
    }),
  );

  it.effect("tell what goes on through one that it is closed, here or by another server", () =>
    Effect.gen(function* () {
      const [one, two] = [yield* opened(), yield* opened()];
      const following = yield* Effect.forEach([one, two], ({ portals, stored }) =>
        Effect.forkChild(portals.over(stored), { startImmediately: true }),
      );
      yield* one.portals.close(one.portal.id);
      yield* Effect.orDie((yield* PortalStore).remove(two.portal.id));
      const ended = Effect.sync(() => following.map((fiber) => fiber.pollUnsafe() !== undefined));
      const all = yield* ended.pipe(
        passing("10 seconds"),
        waitUntil("both to have heard it", (each) => each.every(Boolean)),
      );
      expect(all).toEqual([true, true]);
    }),
  );

  it.effect("lead to a craft of the project alone", () =>
    Effect.gen(function* () {
      const { portals } = yield* opened();
      const strange = craftOf("", { projectId: ProjectId.make("5a0b9f0e-6d1c-4a51-9d0c-1f3a7b0c2d99") });
      const { message } = yield* Effect.flip(portals.open(wanted({ target: { _tag: "Craft", craftId: strange.id } })));
      expect(message).toBe("The project does not have this craft");
    }),
  );

  it.effect("end with their craft, and wait while the plugin of crafts is off", () =>
    Effect.gen(function* () {
      const craft = craftOf("<p>tides</p>");
      const { portals, portal, stored } = yield* opened({ target: { _tag: "Craft", craftId: craft.id } });
      const isListed = Effect.map(portals.list, (all) => all.some(({ id }) => id === portal.id));
      yield* Effect.addFinalizer(() => Effect.sync(() => void (crafts.isOff = false)));
      crafts.isOff = true;
      expect([yield* isListed, (yield* portals.at(portal.label))?.id]).toEqual([true, portal.id]);
      crafts.isOff = false;
      const following = yield* Effect.forkChild(portals.over(stored), { startImmediately: true });
      // As when its data are deleted: nobody tells Portal of it.
      crafts.pages.delete(craft.id);
      yield* Effect.sync(() => following.pollUnsafe() !== undefined).pipe(
        passing("10 seconds"),
        waitUntil("who is there to have heard it", Boolean),
      );
      expect([yield* isListed, yield* portals.at(portal.label)]).toEqual([false, undefined]);
      expect(yield* (yield* PortalStore).get(portal.id)).toBeUndefined();
    }),
  );

  it.effect("could lead to what listens, that of the project first, and to nothing of what sleeps", () =>
    Effect.gen(function* () {
      const { portals } = yield* opened();
      expect(yield* portals.listening(wanted().projectId)).toEqual([
        {
          environmentId: STUDIO.id,
          name: "studio",
          isMain: true,
          ports: [
            { port: 5173, program: null },
            { port: 22, program: "sshd" },
          ],
        },
        { environmentId: ASLEEP.id, name: "night", isMain: false, ports: [] },
      ]);
    }),
  );
});
