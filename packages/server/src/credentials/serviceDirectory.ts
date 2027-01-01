import type { OtherService, StartSignIn } from "@loft/domain/Connection";
import { isOtherService } from "@loft/domain/Connection";
import { NotFound, Rejected } from "@loft/domain/error";
import type { SignInService } from "@loft/plugin/server/SignInService";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import { Changes } from "../changes/Changes.ts";
import { shownService } from "./described.ts";
import type { Method } from "./described.ts";
import { makeOtherServices } from "./otherServices.ts";
import type { DescribedService } from "./otherServices.ts";

export const invalid = (detail: string) => new Rejected({ reason: { _tag: "Invalid" }, detail });

type Place = Pick<StartSignIn, "service" | "address" | "method">;

/** A service is signed in to at its own address, unless somebody may have one of their own elsewhere. */
export const checkAddress = Effect.fnUntraced(function* (service: SignInService, method: Method, address: string) {
  const only =
    (method._tag === "OAuth" ? method.address : undefined) ?? (service.isElsewhere ? address : service.address);
  if (address !== only) {
    return yield* invalid(`${service.name} is signed in to at ${only}, and not at ${address}`);
  }
});

/** The services that Loft knows: those of plugins, for as long as these run, and those that a person described. */
export const makeServiceDirectory = Effect.fn("makeServiceDirectory")(function* () {
  const changes = yield* Changes;
  const others = yield* makeOtherServices();
  const ofPlugins = yield* Ref.make<ReadonlyArray<SignInService>>([]);
  const all = Effect.zipWith(Ref.get(ofPlugins), others.all, (known, own): ReadonlyArray<DescribedService> => [
    ...known,
    ...own,
  ]);

  /** Of these those that a person is shown: one that somebody described only while something uses it. */
  const shownAmong = (services: ReadonlyArray<DescribedService>) =>
    Effect.map(others.used, (used) => services.filter(({ id }) => !isOtherService(id) || used.has(id)));
  const shown = Effect.flatMap(all, shownAmong);

  return {
    all,
    shown,
    shownOf: (services: ReadonlyArray<DescribedService>) =>
      Effect.map(shownAmong(services), (those) => those.map(shownService)),
    /** Knows a service until the scope closes. */
    describe: (service: SignInService) => {
      // A plugin that describes what cannot be is told as it starts.
      const check = Effect.suspend(() => {
        shownService(service);
        return isOtherService(service.id)
          ? Effect.die(new Error(`No plugin may call a service ${service.id}: Loft names those of people so`))
          : Effect.void;
      });
      return Effect.andThen(
        check,
        Effect.acquireRelease(
          Effect.andThen(
            Ref.update(ofPlugins, (known) => [...known, service]),
            changes.tell("connections"),
          ),
          () =>
            Effect.andThen(
              Ref.update(ofPlugins, (known) => known.filter((one) => one !== service)),
              changes.tell("connections"),
            ),
        ),
      );
    },
    find: Effect.fnUntraced(function* ({ service: id, address, method: methodId }: Place) {
      const service = (yield* all).find((one) => one.id === id);
      const method = service?.methods.find((one) => one.id === methodId);
      if (service === undefined || method === undefined) {
        return yield* new NotFound({ entity: "Service", id: `${id}/${methodId}` });
      }
      yield* checkAddress(service, method, address);
      return { service, method };
    }),
    save: Effect.fnUntraced(function* (other: OtherService) {
      const { name, authorize, token, who } = other;
      const isTaken = (yield* shown).some(
        (one) =>
          one.name.toLowerCase() === name.toLowerCase() &&
          (one.other?.authorize !== authorize || one.other.token !== token || one.other.who?.at !== who?.at),
      );
      return isTaken
        ? yield* new Rejected({ reason: { _tag: "NameTaken" }, detail: `A service called ${name} already exists` })
        : shownService(yield* others.save(other));
    }),
  };
});
export type ServiceDirectory = Effect.Success<ReturnType<typeof makeServiceDirectory>>;
