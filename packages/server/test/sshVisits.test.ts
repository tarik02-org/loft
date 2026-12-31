// @module-tag database
import { expect, it } from "@effect/vitest";
import type { Limits } from "@loft/domain/Auth";
import type { LevelId } from "@loft/domain/LevelId";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ENVIRONMENTS } from "@loft/domain/TurnedOff";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";

import { makeOutsideWith } from "./support/kits/outsideKit.ts";
import { makeStandIns, until, visit as visitAt } from "./support/kits/sshVisitKit.ts";
import type { Seen } from "./support/kits/sshVisitKit.ts";
import { forFile } from "./support/forFile.ts";
import { connect } from "./support/loft/apiServer.ts";
import { WITH_LOCAL } from "./support/loft/local.ts";

const programs = await forFile(makeStandIns);
const { server, session, owner, token, turnAccess } = await forFile(
  makeOutsideWith({ ...WITH_LOCAL, LOFT_LINK_DIR: programs }),
);
const everywhere = (level: LevelId): Limits => [{ level, reach: { _tag: "Everywhere" } }];

const visit = (name: string, headers: Record<string, string>) => visitAt(server.host, name, headers);
const isOver = (seen: Seen) => until(seen, "the end", (now) => now.isOver);
const visits = owner["environments.visits"]();
const names = (headers: Record<string, string>) =>
  Effect.map(server.request("GET /api/cli/environments", { headers }), ({ text }): unknown => JSON.parse(text));

it.live("connects with a server that it has brought there, and says who is in the environment for that long", () =>
  Effect.gen(function* () {
    const { bearer, name } = yield* token(everywhere("full"));
    expect(yield* names(bearer)).toEqual(["local"]);
    const [environment] = yield* owner["environments.list"]();
    yield* Effect.gen(function* () {
      const { socket, seen } = yield* visit("LOCAL", bearer);
      yield* until(seen, "the server there", ({ bytes }) => bytes === "SSH ");
      socket.send(new TextEncoder().encode("\u001B"));
      // What it says to the person comes by another way than its bytes, so either may be here first.
      yield* until(seen, "the answer", ({ bytes, words }) => bytes === "SSH \u001B" && words.length > 1);
      expect(seen.words).toEqual(["Said: Bringing ssh to local…", "Said: a word for the person"]);
      expect(yield* visits).toEqual([{ environmentId: environment?.id, access: name }]);
      // The next one finds it there.
      const next = yield* visit("local", bearer);
      yield* until(next.seen, "the server there", ({ bytes, words }) => bytes === "SSH " && words.length > 0);
      expect(next.seen.words).toEqual(["Said: a word for the person"]);
      expect(yield* visits).toHaveLength(2);
    }).pipe(Effect.scoped);
    expect(yield* visits.pipe(waitUntil("nobody", (all) => all.length === 0))).toEqual([]);
  }),
);

it.live("is over at once when the access goes no longer that far, is turned off or removed", () =>
  Effect.gen(function* () {
    const beginning = Effect.gen(function* () {
      const made = yield* token(everywhere("full"));
      const { seen } = yield* visit("local", made.bearer);
      yield* until(seen, "the server there", ({ bytes }) => bytes === "SSH ");
      return { ...made, seen };
    });
    const lesser = yield* beginning;
    const body = { limits: everywhere("colleague") };
    yield* server.request(`PUT ${lesser.path}/limits`, { headers: session, body });
    yield* isOver(lesser.seen);
    expect(lesser.seen.words.at(-1)).toBe("Refused: There's no environment local that you can open with this sign-in");

    const off = yield* beginning;
    yield* turnAccess(off.id, true);
    yield* isOver(off.seen);

    const removed = yield* beginning;
    yield* server.request(`DELETE ${removed.path}`, { headers: session });
    yield* isOver(removed.seen);
    expect(yield* visits.pipe(waitUntil("nobody", (all) => all.length === 0))).toEqual([]);
  }).pipe(Effect.scoped),
);

it.live("says the same of one that is out of reach as of one that is not there", () =>
  Effect.gen(function* () {
    const { bearer } = yield* token(everywhere("read"));
    expect(yield* names(bearer)).toEqual([]);
    for (const name of ["local", "nowhere"]) {
      const { seen } = yield* visit(name, bearer);
      yield* isOver(seen);
      expect(seen).toMatchObject({
        bytes: "",
        words: [`Refused: There's no environment ${name} that you can open with this sign-in`],
      });
    }
  }).pipe(Effect.scoped),
);

it.live("says of one that is turned off that it is", () =>
  Effect.gen(function* () {
    const { bearer } = yield* token(everywhere("full"));
    // Nobody goes there, so nobody has to be there.
    const quay = yield* owner["environments.create"]({
      name: "quay",
      target: { _tag: "Ssh", host: "quay.example" },
      zones: NO_ZONE,
    });
    yield* owner["turnedOff.set"]({ page: ENVIRONMENTS, row: quay.id, isOff: true });
    const { seen } = yield* visit("quay", bearer);
    yield* isOver(seen);
    expect(seen.words).toEqual(["Refused: Environment quay is unavailable: it is turned off in Settings"]);
    yield* owner["environments.remove"]({ environmentId: quay.id });
  }).pipe(Effect.scoped),
);

it.live("is for programs with an access, and not for a page or for nobody", () =>
  Effect.gen(function* () {
    for (const headers of [{}, session]) {
      expect(yield* connect(`ws://${server.host}/api/cli/ssh/local`, headers)).toBeUndefined();
    }
    expect((yield* server.request("GET /api/cli/environments", { headers: session })).status).toBe(403);
  }),
);
