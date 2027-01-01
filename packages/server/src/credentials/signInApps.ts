import type { ChangeOAuthApp, NewOAuthApp, OAuthApp, StartSignIn } from "@loft/domain/Connection";
import { NotFound, Rejected } from "@loft/domain/error";
import type { OAuthMethod, SignInService } from "@loft/plugin/server/SignInService";
import { oauthAppSecretId } from "@loft/domain/Secret";
import * as FreeName from "@loft/utils/FreeName";
import * as Effect from "effect/Effect";

import { CredentialUses } from "./CredentialUses.ts";
import { OAuthApps } from "./OAuthApps.ts";
import type { StoredApp } from "./OAuthApps.ts";
import { checkAddress, invalid } from "./serviceDirectory.ts";
import type { ServiceDirectory } from "./serviceDirectory.ts";

/** What an app is called that nobody has given a name. */
const nameOfApp = (
  { service, address }: Pick<OAuthApp, "service" | "address">,
  services: ReadonlyArray<SignInService>,
) => `${services.find(({ id }) => id === service)?.name ?? service} · ${new URL(address).host}`;

const named = ({ name, ...app }: StoredApp, services: ReadonlyArray<SignInService>): OAuthApp => ({
  ...app,
  name: name ?? nameOfApp(app, services),
});

/** The apps by which people sign in on the pages of services, each with a name that no other has. */
export const makeSignInApps = Effect.fn("makeSignInApps")(function* (directory: ServiceDirectory) {
  const apps = yield* OAuthApps;
  const uses = yield* CredentialUses;

  const shownAmong = (services: ReadonlyArray<SignInService>) =>
    Effect.map(apps.list, (all) => all.map((app) => named(app, services)));
  const shown = Effect.flatMap(directory.all, shownAmong);

  /** People tell apps apart by their names, so no two have the same. */
  const checkName = Effect.fnUntraced(function* (name: string | null | undefined, of?: OAuthApp["id"]) {
    if (name !== null && name !== undefined && (yield* shown).some((app) => app.id !== of && app.name === name)) {
      return yield* new Rejected({
        reason: { _tag: "NameTaken" },
        detail: `An OAuth app called ${name} already exists`,
      });
    }
    return undefined;
  });

  const create = Effect.fnUntraced(function* (app: NewOAuthApp, newId?: string) {
    const { service: id, address, name, secret: given } = app;
    const all = yield* directory.all;
    const service = all.find((one) => one.id === id);
    const method = service?.methods.find((one): one is OAuthMethod => one._tag === "OAuth");
    if (service === undefined || method === undefined) {
      return yield* new NotFound({ entity: "Service", id });
    }
    yield* checkAddress(service, method, address);
    if (given === null && method.client.needsSecret) {
      return yield* invalid("It needs the client's secret too");
    }
    yield* checkName(name);
    const taken = new Set((yield* shownAmong(all)).map((one) => one.name));
    const own = nameOfApp(app, all);
    // Only a second one at the same place needs a name of its own to be told apart.
    return yield* apps.create({ ...app, name: name ?? (taken.has(own) ? FreeName.among(taken, own) : null) }, newId);
  });

  const remove = (id: OAuthApp["id"]) => Effect.andThen(apps.remove(id), uses.forget(oauthAppSecretId(id)));

  return {
    shownAmong,
    create,
    remove,
    madeAs: (newId: string) => Effect.map(apps.list, (all) => all.find(({ id }) => id === newId)?.id),
    change: Effect.fnUntraced(function* (change: ChangeOAuthApp) {
      yield* checkName(change.name, change.id);
      yield* apps.change(change);
    }),
    /** By which app a person signs in. */
    by: Effect.fnUntraced(function* ({ app: id, service, address }: StartSignIn) {
      const app = yield* apps.get(id);
      if (app === undefined) {
        return yield* invalid(
          `There's no OAuth app at ${new URL(address).host} to sign in with, or its secret can't be opened`,
        );
      }
      return app.service === service && app.address === address
        ? app
        : yield* invalid(`This app is of ${new URL(app.address).host}`);
    }),
  };
});
export type SignInApps = Effect.Success<ReturnType<typeof makeSignInApps>>;
