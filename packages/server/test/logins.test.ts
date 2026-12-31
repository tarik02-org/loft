// @module-tag database
import { OWN_STORE } from "@loft/domain/Credential";
import { CredentialName } from "@loft/domain/Keychain";
import type { LoginSaid, NewValue } from "@loft/domain/Keychain";
import { WebSite } from "@loft/domain/Site";
import type { Site } from "@loft/domain/Site";
import type * as Zone from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { Credentials } from "../src/credentials/Credentials.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { environment, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { tablesWith } from "./support/tablesWith.ts";
import { FREE_CREDENTIALS, zoneSays } from "./support/policies.ts";

const SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const web = (address: string): Site => ({ _tag: "Web", address: WebSite.make(address) });

const openZone = Effect.gen(function* () {
  const { id } = yield* zone;
  yield* zoneSays(id, ...FREE_CREDENTIALS);
  return { id };
});
const add = Effect.fnUntraced(function* (
  name: string,
  zoneIds: ReadonlyArray<Zone.ZoneId>,
  login: LoginSaid,
  value: NewValue = { _tag: "Login", username: `user-of-${name}`, password: `password-of-${name}` },
) {
  const keychain = yield* makeKeychain();
  return yield* keychain.create({
    store: OWN_STORE,
    name: CredentialName.make(name),
    description: "",
    zones: onlyIn(...zoneIds),
    value,
    login,
  });
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("finds an agent the logins of a site, with user names and without passwords", () =>
    Effect.gen(function* () {
      const [mine, other] = [yield* openZone, yield* openZone];
      yield* add("shop", [mine.id], { sites: [web("shop.example.com")], code: SEED });
      yield* add("forge", [mine.id], { sites: [web("*.example.org")] });
      yield* add("elsewhere", [other.id], { sites: [web("shop.example.com")] });
      const { id } = yield* thread([yield* environment(mine.id)]);
      const find = Effect.fnUntraced(function* (site?: string) {
        return resultOf(yield* say(id, call("find_login", site === undefined ? {} : { site })));
      });
      const seen = {
        shop: yield* find("https://shop.example.com/sign-in?next=/"),
        forge: yield* find("git.example.org"),
        stranger: yield* find("shop.example.com.evil.example"),
        all: yield* find(),
        wrong: yield* find("http://"),
      };
      expect(seen.shop?.text).toContain("loft/shop");
      expect(seen.shop?.text).toContain("user-of-shop");
      expect(seen.shop?.text).not.toContain("loft/forge");
      expect(seen.forge?.text).toContain("loft/forge");
      expect(seen.stranger?.text).not.toContain("loft/");
      expect(seen.all?.text).toContain("loft/shop");
      expect(seen.all?.text).toContain("loft/forge");
      expect(seen.wrong).toMatchObject({ isError: true });
      const told = Object.values(seen).map((one) => one?.text);
      // One of another zone, and what opens anything.
      for (const text of ["elsewhere", "password-of", SEED]) {
        expect(told.join("\n")).not.toContain(text);
      }
    }),
  );

  it.effect("gives a command the code that is good now beside the password, and hides both", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* openZone;
      const env = yield* environment(zoneId);
      const [withCode, without] = [
        yield* add("coded", [zoneId], { sites: [], code: SEED }),
        yield* add("uncoded", [zoneId], { sites: [] }),
      ];
      const { id } = yield* thread([env]);
      const command = `printf %s "$SHOP_CODE" > code; printf %s "\${FORGE_CODE-none}" > none; echo "it is $SHOP_CODE"`;
      const items = yield* say(
        id,
        call("bash", { command, cwd: env.cwd, credentials: { SHOP: withCode, FORGE: without } }),
      );
      const fs = yield* FileSystem.FileSystem;
      const seen = {
        result: resultOf(items)?.text,
        code: yield* fs.readFileString(`${env.cwd}/code`),
        none: yield* fs.readFileString(`${env.cwd}/none`),
        tables: yield* tablesWith(SEED),
      };
      expect(seen.code).toMatch(/^\d{6}$/);
      expect(seen.none).toBe("none");
      expect(seen.result).toContain("it is ");
      expect(seen.result).not.toContain(seen.code);
      expect(seen.tables).toEqual([]);
    }),
  );
  it.effect("counts each way to use a login by itself", () =>
    Effect.gen(function* () {
      const uses = yield* CredentialUses;
      const ref = yield* add("used", [], { sites: [] });
      for (const by of ["copied", "page", "commits", "command"] as const) {
        yield* uses.record(ref, { by });
        yield* uses.record(ref, { by });
      }
      const seen = (yield* uses.all).get(ref);
      expect(seen?.map(({ by, count }) => [by, count]).toSorted()).toEqual([
        ["command", 2],
        ["commits", 2],
        ["copied", 2],
        ["page", 2],
      ]);
    }),
  );

  it.effect("keeps a login with a kind of site that only a later version knows", () =>
    Effect.gen(function* () {
      const [credentials, sql] = [yield* Credentials, yield* SqlClient.SqlClient];
      const ref = yield* add("of-later", [], { sites: [web("shop.example.com")] });
      yield* sql`UPDATE logins SET sites = sites || '[{"_tag": "Program", "id": "later"}]'::jsonb WHERE name = 'of-later'`;
      const seen = (yield* credentials.list).find((one) => one.ref === ref)?.sites;
      expect(seen).toEqual([web("shop.example.com")]);
    }),
  );
});
