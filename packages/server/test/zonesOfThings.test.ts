// @module-tag database
import { OWN_STORE, credentialRefOf } from "@loft/domain/Credential";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { ProviderId } from "@loft/domain/Template";
import type { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, isIn, onlyIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { Catalog } from "../src/catalog/Catalog.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { MachineTemplates } from "../src/machines/MachineTemplates.ts";
import { McpRegistry } from "../src/mcp/McpRegistry.ts";
import { zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

let made = 0;
/** One of each kind that is in these zones, and says in which it is. */
const oneOfEach = Effect.fnUntraced(function* (zones: Zones) {
  const name = `of-zones-${(made += 1)}`;
  const [catalog, credentials] = [yield* Catalog, yield* Credentials];
  const [templates, registry] = [yield* MachineTemplates, yield* McpRegistry];
  const spec = { cpus: 1, memoryMb: 512, setup: "", folders: ["work"], retention: {} } as const;
  const environment = yield* catalog.createEnvironment({ name, target: { _tag: "Ssh", host: "pier.example" }, zones });
  const template = yield* templates.create({
    name,
    provider: ProviderId.make("none"),
    image: "debian",
    ...spec,
    zones,
  });
  const server = McpServerName.make(name);
  yield* registry.create(
    { name: server, title: name, at: atAddress("https://pier.example"), signIn: { _tag: "None" }, zones },
    { level: null },
  );
  const ref = credentialRefOf(name);
  yield* credentials.create({ ref, description: OWN_STORE, zones }, { _tag: "Secret", value: Redacted.make(name) });
  const zonesOf = Effect.all({
    environment: Effect.map(catalog.environment(environment.id), (one) => one.zones),
    template: Effect.map(templates.get(template.id), (one) => one.zones),
    server: Effect.map(registry.get(server), (one) => one.zones),
    credential: Effect.map(credentials.list, (all) => all.find((one) => one.ref === ref)?.zones),
  });
  return { zonesOf };
});
const inEach = (zones: Zones) => ({ environment: zones, template: zones, server: zones, credential: zones });

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("things of all zones", (it) => {
  it.effect("are in a zone at once that is made later, and never in one that is excepted", () =>
    Effect.gen(function* () {
      const { id: excepted } = yield* zone;
      const { zonesOf } = yield* oneOfEach({ _tag: "All", except: [excepted] });
      const { id: later } = yield* zone;
      const where = (zoneId: ZoneId) =>
        Effect.map(zonesOf, (all) => Object.values(all).map((zones) => zones !== undefined && isIn(zones, zoneId)));
      expect(yield* where(later)).toEqual([true, true, true, true]);
      expect(yield* where(excepted)).toEqual([false, false, false, false]);
    }),
  );

  it.effect("lose a zone that is deleted, also those that were only there", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const [stays, goes] = [yield* zone, yield* zone];
      const besides = yield* oneOfEach({ _tag: "All", except: [goes.id] });
      const some = yield* oneOfEach(onlyIn(stays.id, goes.id));
      const one = yield* oneOfEach(onlyIn(goes.id));
      yield* catalog.removeZone(goes.id);
      expect(yield* besides.zonesOf).toEqual(inEach(ALL_ZONES));
      expect(yield* some.zonesOf).toEqual(inEach(onlyIn(stays.id)));
      expect(yield* one.zonesOf).toEqual(inEach(onlyIn()));
    }),
  );
});
