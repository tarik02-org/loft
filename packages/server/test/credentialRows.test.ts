// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { CredentialRef, credentialRefOf } from "@loft/domain/Credential";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";
import { now } from "@loft/database/time";

import { Access } from "../src/access/Access.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { GivenCredentials } from "../src/credentials/GivenCredentials.ts";
import { makeStartedSignIns } from "../src/credentials/startedSignIns.ts";
import { credentialPlace } from "../src/secrets/places.ts";
import { Secrets } from "../src/secrets/Secrets.ts";
import { thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

const dies = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), (exit) => Exit.isFailure(exit) && Cause.hasDies(exit.cause));
/** No credential can have this name, so it was written by something else than Loft. */
const ODD = "two words";

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("lets nobody use a credential while something that a thread was given cannot be read", () =>
    Effect.gen(function* () {
      const time = yield* now;
      const [given, credentials, sql] = [yield* GivenCredentials, yield* Credentials, yield* SqlClient.SqlClient];
      const { id: zoneId } = yield* zone;
      const { id } = yield* thread();
      const ref = CredentialRef.make("loft/well");
      yield* credentials.create(
        { ref, description: "", zones: onlyIn(zoneId) },
        { _tag: "Secret", value: Redacted.make("v") },
      );
      yield* sql`INSERT INTO thread_credentials (thread_id, name, given_at) VALUES (${id}, 'well', ${time})`;
      const before = [...(yield* given.here(id))];
      yield* sql`INSERT INTO credentials (name, kind, description, sealed, created_at) VALUES (${ODD}, 'secret', '', '\\x00', ${time})`;
      yield* sql`INSERT INTO thread_credentials (thread_id, name, given_at) VALUES (${id}, ${ODD}, ${time})`;
      const isRefused = yield* dies(given.here(id));
      const isUseRefused = yield* dies(
        (yield* Access).check(
          { threadId: id, callId: CallId.make("c1") },
          { kind: "credential.use", target: ref, detail: "" },
        ),
      );
      yield* sql`DELETE FROM credentials WHERE name = ${ODD}`;
      const seen = { before, isRefused, isUseRefused, after: [...(yield* given.here(id))], ref };
      expect(seen).toMatchObject({ before: [seen.ref], isRefused: true, isUseRefused: true, after: [seen.ref] });
    }),
  );

  it.effect("finishes no sign-in to a server whose name cannot be one, and leaves nothing of it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const started = yield* makeStartedSignIns();
      yield* sql`
        INSERT INTO mcp_servers (name, at, sign_in)
        VALUES (${ODD}, '{"_tag": "Address", "url": "https://odd.example.com", "isPrivate": false}', '{"_tag": "None"}')
      `;
      const browser = yield* started.keep(
        { state: "s", browser: undefined, rest: Redacted.make("rest"), isFromShell: false },
        { _tag: "Service" },
      );
      yield* sql`UPDATE sign_ins SET mcp_server = ${ODD}`;
      const callback = new URLSearchParams({ state: "s" });
      const isRefused = yield* dies(started.take("McpServer", callback, browser));
      const left = yield* sql`SELECT 1 FROM sign_ins`;
      yield* sql`DELETE FROM mcp_servers WHERE name = ${ODD}`;
      const seen = { isRefused, left: left.length };
      expect(seen).toEqual({ isRefused: true, left: 0 });
    }),
  );

  it.effect.each([
    { _tag: "Age", identity: Redacted.make("identity"), recipient: "age1" },
    { _tag: "Gpg", privateKey: Redacted.make("private"), publicKey: "public", fingerprint: "F" },
  ] as const)("keeps a key by its kind, and by another one once something else is written there: $_tag", (value) =>
    Effect.gen(function* () {
      const credentials = yield* Credentials;
      const ref = credentialRefOf("of-a-kind");
      const kind = Effect.map(credentials.list, (all) => all.find((one) => one.ref === ref)?.kind);
      yield* credentials.create({ ref, description: "", zones: NO_ZONE }, value);
      const seen = { before: yield* kind, read: (yield* credentials.read(ref))._tag };
      yield* credentials.write({ ref, description: "", zones: NO_ZONE }, { _tag: "Secret", value: Redacted.make("v") });
      const after = yield* kind;
      yield* credentials.remove(ref);
      expect({ ...seen, after }).toEqual({ before: value._tag.toLowerCase(), read: value._tag, after: "secret" });
    }),
  );

  it.effect("says of a value that only a later version can read that it cannot be read", () =>
    Effect.gen(function* () {
      const [credentials, secrets, sql] = [yield* Credentials, yield* Secrets, yield* SqlClient.SqlClient];
      const ref = credentialRefOf("of-later");
      yield* credentials.create(
        { ref, description: "", zones: NO_ZONE },
        { _tag: "Secret", value: Redacted.make("v") },
      );
      const later = Redacted.make('{"_tag":"Later","value":"barnacle"}');
      const sealed = yield* secrets.seal(later, credentialPlace(ref, "secret"));
      yield* sql`UPDATE credentials SET sealed = ${sealed} WHERE name = 'of-later'`;
      const seen = yield* Effect.flip(credentials.read(ref));
      yield* credentials.remove(ref);
      expect(seen._tag).toBe("StoreUnavailable");
      expect(seen.message).toContain("loft/of-later");
      expect(seen.message).not.toContain("barnacle");
    }),
  );

  it.effect("lists all others beside a credential of a kind that only a later version knows", () =>
    Effect.gen(function* () {
      const [credentials, sql] = [yield* Credentials, yield* SqlClient.SqlClient];
      const value = { _tag: "Secret", value: Redacted.make("v") } as const;
      for (const name of ["of-now", "of-later"]) {
        yield* credentials.create({ ref: credentialRefOf(name), description: "", zones: NO_ZONE }, value);
      }
      yield* sql`ALTER TABLE credentials DROP CONSTRAINT credentials_kind_check`;
      yield* sql`UPDATE credentials SET kind = 'later' WHERE name = 'of-later'`;
      const listed = (yield* credentials.list).map(({ ref }) => ref);
      yield* sql`DELETE FROM credentials WHERE name IN ('of-now', 'of-later')`;
      const names = listed.filter((ref) => ref.startsWith("loft/of-"));
      expect(names).toEqual(["loft/of-now"]);
    }),
  );
});
