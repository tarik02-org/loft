import { MachineRpcs } from "@loft/domain/MachineRpcs";
import { Rejected } from "@loft/domain/error";
import { partsOver, sizeOf } from "@loft/domain/Template";
import type { MachineSpec, SaveTemplate } from "@loft/domain/Template";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { once } from "@loft/database/once";
import { EnvironmentProviders } from "../environments/EnvironmentProviders.ts";
import { Machines } from "./Machines.ts";
import { MachineTemplates } from "./MachineTemplates.ts";
import { checkRoom } from "./room.ts";
import { TemplateImages } from "./TemplateImages.ts";

const CALLED = { cpus: "CPU", memoryMb: "memory", diskGb: "disk" } as const;

export const machineRpcs = MachineRpcs.toLayer(
  Effect.gen(function* () {
    const { environments } = yield* Catalog;
    const machines = yield* Machines;
    const templates = yield* MachineTemplates;
    const { pinned } = yield* TemplateImages;
    const providers = yield* EnvironmentProviders;
    /** Sandboxes would only be refused later. One whose provider is away is looked at then. */
    const mustFit = Effect.fnUntraced(function* (spec: SaveTemplate, before?: MachineSpec) {
      const [over] = partsOver(sizeOf(spec), spec.growsTo);
      if (over !== undefined) {
        const detail = `Agents can't grow it to less ${CALLED[over]} than it has. Enter more, or leave that empty`;
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail });
      }
      const provider = (yield* providers.all).find(({ id }) => id === spec.provider);
      if (provider !== undefined) {
        yield* checkRoom(provider, sizeOf(spec), before?.provider === spec.provider ? sizeOf(before) : undefined);
      }
      return undefined;
    });
    return MachineRpcs.of({
      "machines.list": () => machines.list,
      "machines.create": ({ newId, ...machine }) =>
        once(
          newId,
          (id) => Effect.map(environments, (all) => all.find((one) => one.id === id)),
          machines.create(machine, undefined, newId),
        ),
      "machines.update": ({ environmentId, ...change }) => machines.update(environmentId, change),
      "machines.renew": ({ environmentId, ...change }) => machines.renew(environmentId, change),
      "machines.resize": ({ environmentId, ...change }) => machines.resize(environmentId, change),
      "machines.remove": ({ environmentId }) => machines.remove(environmentId),
      "machines.changeMany": machines.changeMany,
      "machines.stopMany": ({ environmentIds }) => machines.stopMany(environmentIds),
      "machines.providers": () => machines.providers,
      "machines.templates": () => templates.list,
      "machines.createTemplate": ({ newId, ...template }) =>
        once(
          newId,
          (id) => Effect.map(templates.list, (all) => all.find((one) => one.id === id)),
          Effect.gen(function* () {
            yield* mustFit(template);
            return yield* templates.create(yield* pinned(template), newId);
          }),
        ),
      "machines.updateTemplate": ({ templateId, ...template }) =>
        Effect.gen(function* () {
          const before = yield* templates.get(templateId);
          yield* mustFit(template, before);
          return yield* templates.update(templateId, yield* pinned(template, before));
        }),
      "machines.removeTemplate": ({ templateId }) => templates.remove(templateId),
    });
  }),
);
