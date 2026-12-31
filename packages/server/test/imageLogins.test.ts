// @module-tag database
import { expect, layer } from "@effect/vitest";
import { OWN_STORE } from "@loft/domain/Credential";
import { CredentialName } from "@loft/domain/Keychain";
import { WebSite } from "@loft/domain/Site";
import type { SaveTemplate } from "@loft/domain/Template";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import type { RegistryAccess } from "@loft/plugin/server/EnvironmentProvider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { makeKeychain } from "../src/keychain/keychain.ts";
import { Machines } from "../src/machines/Machines.ts";
import { MachineTemplates } from "../src/machines/MachineTemplates.ts";
import { arrived, bringProvider, endMachines, folders, template } from "./support/kits/machinery.ts";
import { LoftWithMachines } from "./support/loft/loftWithMachines.ts";
import { zone } from "./support/loft/acting.ts";

endMachines();

let logins = 0;
const login = Effect.fnUntraced(function* (site: string, zoneIds: ReadonlyArray<ZoneId>) {
  const name = `registry-${(logins += 1)}`;
  return yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name: CredentialName.make(name),
    description: "",
    zones: onlyIn(...zoneIds),
    value: { _tag: "Login", username: name, password: `token of ${name}` },
    login: { sites: [{ _tag: "Web", address: WebSite.make(site) }] },
  });
});
const userOf = (ref: string) => ref.slice(ref.indexOf("/") + 1);

/** Makes an environment from an image, and tells by whose login its provider was asked for it. */
const made = Effect.fnUntraced(function* (zoneId: ZoneId, said: Partial<SaveTemplate>) {
  const of = yield* folders();
  const given: Array<RegistryAccess | undefined> = [];
  yield* bringProvider(of, (provider) => ({
    ...provider,
    create: (machine) => {
      given.push(machine.access);
      return provider.create(machine);
    },
  }));
  const box = yield* template(of, [zoneId], said);
  const environment = yield* (yield* Machines).create({ templateId: box.id, projectId: null });
  const now = yield* arrived(environment.id, "hot");
  return {
    box,
    environment,
    problem: now?.problem,
    given: given.map((one) => (one === undefined ? "nobody" : [one.user, Redacted.value(one.token)])),
  };
});
const IMAGE = "ghcr.io/kim/box:1";

layer(LoftWithMachines, { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("gets an image by the login of its zone whose site is the registry", () =>
    Effect.gen(function* () {
      const [own, other] = [(yield* zone).id, (yield* zone).id];
      yield* login("ghcr.io", [other]);
      yield* login("registry.example.com", [own]);
      expect((yield* made(own, { image: IMAGE })).given).toEqual(["nobody"]);
      const ref = yield* login("ghcr.io", [own]);
      expect((yield* made(own, { image: IMAGE })).given).toEqual([[userOf(ref), `token of ${userOf(ref)}`]]);
      expect((yield* made(own, { image: "debian" })).given).toEqual(["nobody"]);
    }),
  );

  it.effect("asks for a choice between several, and takes the one that the template names", () =>
    Effect.gen(function* () {
      const { id } = yield* zone;
      yield* login("ghcr.io", [id]);
      yield* login("ghcr.io", [id]);
      const refused = yield* made(id, { image: IMAGE });
      expect(refused.given).toEqual([]);
      expect(refused.problem).toContain("There are several logins for ghcr.io");
      // One that is in no zone: only the server uses it, and no agent can ask for it.
      const chosen = yield* login("registry.example.com", []);
      expect((yield* made(id, { image: IMAGE, login: chosen })).given).toEqual([
        [userOf(chosen), `token of ${userOf(chosen)}`],
      ]);
    }),
  );

  it.effect("keeps a login that a template or an environment names", () =>
    Effect.gen(function* () {
      const { id } = yield* zone;
      const ref = yield* login("ghcr.io", []);
      const { box, environment } = yield* made(id, { image: IMAGE, login: ref });
      const { remove } = yield* makeKeychain();
      expect(yield* Effect.flip(remove(ref))).toMatchObject({
        detail: expect.stringContaining(`Template ${box.name}`),
      });
      yield* (yield* MachineTemplates).remove(box.id);
      expect(yield* Effect.flip(remove(ref))).toMatchObject({ detail: expect.stringContaining(environment.name) });
      yield* (yield* Machines).remove(environment.id);
      yield* arrived(environment.id, "deleted");
      yield* remove(ref);
    }),
  );
});
