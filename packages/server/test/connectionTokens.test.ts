// @module-tag database
import { MethodId, ServiceId } from "@loft/domain/Connection";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Redacted from "effect/Redacted";
import { beforeEach, expect, layer } from "@effect/vitest";

import { Connections } from "../src/credentials/Connections.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import type { CredentialValue } from "../src/credentials/value.ts";
import { environment, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";
import { databaseMissed, loseDatabase } from "./support/loft/losable.ts";
import { call } from "./support/plain.ts";
import { CLIENT, octoPlugin, startService } from "./support/fakes/serviceServer.ts";
import { FREE_CREDENTIALS, zoneSays } from "./support/policies.ts";
// As GitHub, it says no with HTTP 200.
const octo = await forFile(startService({ refusesWith200: true }));
beforeEach(() => {
  octo.now.expiresIn = 3600;
  octo.now.gave = Effect.void;
});

/** The database comes back once something has not reached it. */
const backSoon = Effect.andThen(
  databaseMissed,
  Effect.sync(() => {
    loseDatabase(false);
  }),
);

const service = ServiceId.make("octo");
const address = octo.origin;

/** Signs in on the page, with a token that is as good as over. */
const signedIn = Effect.fnUntraced(function* (login: string, zoneIds: ReadonlyArray<ZoneId> = []) {
  const connections = yield* Connections;
  const [known] = (yield* connections.all).apps;
  const app =
    known?.id ??
    (yield* connections.createApp({
      name: null,
      service,
      address,
      clientId: CLIENT.id,
      secret: Redacted.make(CLIENT.secret),
    }));
  octo.now.login = login;
  octo.now.expiresIn = 1;
  const { page, browser } = yield* connections.start(
    {
      service,
      address,
      method: MethodId.make("oauth"),
      app,
      name: login,
      zones: onlyIn(...zoneIds),
      again: null,
      settings: "connections",
    },
    { origin: "http://localhost:4401", browser: undefined },
  );
  const back = yield* Effect.promise(() => fetch(page, { redirect: "manual" }));
  const { end, ref } = yield* connections.finish(new URL(back.headers.get("location") ?? "").searchParams, browser);
  octo.now.expiresIn = 3600;
  return end === "done" && ref !== null ? ref : yield* Effect.die(new Error(`The sign-in was ${end}`));
});
const accessOf = (value: CredentialValue) => (value._tag === "OAuth" ? Redacted.value(value.accessToken) : "");
const isGood = (token: string) => octo.access.has(token);

layer(LoftTest({ plugins: [octoPlugin(octo.origin)] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("keeps a token that it got as the database went away", () =>
    Effect.gen(function* () {
      const credentials = yield* Credentials;
      const ref = yield* signedIn("outage");
      octo.now.gave = Effect.andThen(
        Effect.sync(() => {
          loseDatabase(true);
        }),
        Effect.forkDetach(backSoon, { startImmediately: true }),
      );
      const before = octo.refreshes();
      const renewed = accessOf(yield* credentials.current(ref));
      const seen = { renewed, kept: accessOf(yield* credentials.read(ref)), refreshes: octo.refreshes() - before };
      expect(isGood(seen.renewed)).toBe(true);
      expect(seen.kept).toBe(seen.renewed);
      expect(seen.refreshes).toBe(1);
    }),
  );
  it.effect("gives commands a token that is good now", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      yield* zoneSays(zoneId, ...FREE_CREDENTIALS);
      const ref = yield* signedIn("commands", [zoneId]);
      const machine = yield* environment(zoneId);
      const { id } = yield* thread([machine]);
      yield* say(
        id,
        call("bash", { command: `printf %s "$TOKEN" > token`, cwd: machine.cwd, credentials: { TOKEN: ref } }),
      );
      const given = {
        token: yield* (yield* FileSystem.FileSystem).readFileString(`${machine.cwd}/token`),
        kept: accessOf(yield* (yield* Credentials).read(ref)),
      };
      expect(given.token).toBe(given.kept);
      expect(isGood(given.token)).toBe(true);
      expect(octo.refreshes()).toBeGreaterThan(0);
    }),
  );
});
