import { OAuthAppId } from "@loft/domain/Connection";
import type { NewOAuthApp } from "@loft/domain/Connection";
import { NotFound, Rejected } from "@loft/domain/error";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { isBy, OAuthApps } from "./OAuthApps.ts";
import type { OpenedApp } from "./OAuthApps.ts";

type Kept = Omit<NewOAuthApp, "callback"> & Pick<OpenedApp, "id" | "callback">;

const opened = (app: Kept | undefined): OpenedApp | undefined => {
  if (app === undefined) {
    return undefined;
  }
  const { id, service, address, clientId, callback, secret } = app;
  return { id, service, address, clientId, callback, client: { id: clientId, secret } };
};

/** `OAuthApps` in memory, where every secret opens. */
export const OAuthAppsTest = Layer.sync(OAuthApps, () => {
  let apps: ReadonlyArray<Kept> = [];
  return OAuthApps.of({
    list: Effect.sync(() =>
      apps
        .map(({ secret, ...app }) => ({ ...app, hasSecret: secret !== null }))
        .toSorted((one, other) => {
          const [mine, theirs] = [`${one.service} ${one.address}`, `${other.service} ${other.address}`];
          return mine === theirs ? 0 : mine < theirs ? -1 : 1;
        }),
    ),
    get: (id) => Effect.sync(() => opened(apps.find((app) => app.id === id))),
    knownAs: (known) => Effect.sync(() => opened(apps.find((app) => isBy(app, known)))),
    create: ({ callback = null, ...app }, newId = crypto.randomUUID()) =>
      Effect.suspend(() => {
        if (apps.some((one) => isBy(one, app))) {
          return Effect.fail(
            new Rejected({ reason: { _tag: "NameTaken" }, detail: "There is an app with this client ID already" }),
          );
        }
        const id = OAuthAppId.make(newId);
        apps = [...apps, { ...app, id, callback }];
        return Effect.succeed(id);
      }),
    change: ({ id, name, secret, callback }) =>
      Effect.suspend(() => {
        const before = apps.find((app) => app.id === id);
        if (before === undefined) {
          return Effect.fail(new NotFound({ entity: "App", id }));
        }
        const after = {
          ...before,
          ...(name === undefined ? {} : { name }),
          ...(secret === undefined ? {} : { secret }),
          ...(callback === undefined ? {} : { callback }),
        };
        apps = apps.map((app) => (app === before ? after : app));
        return Effect.void;
      }),
    remove: (id) =>
      Effect.sync(() => {
        apps = apps.filter((app) => app.id !== id);
      }),
  });
});
