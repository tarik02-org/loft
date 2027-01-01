import { ServiceAddress, ServiceId } from "@loft/domain/Connection";
import type { NewOAuthApp } from "@loft/domain/Connection";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { OAuthApps } from "../../../src/credentials/OAuthApps.ts";

/** One that no other test has. */
export const appAt = (more: Partial<NewOAuthApp> = {}): NewOAuthApp => ({
  name: null,
  service: ServiceId.make("octo"),
  address: ServiceAddress.make("https://octo.example"),
  clientId: crypto.randomUUID(),
  secret: Redacted.make("client/secret+1"),
  ...more,
});

/** What `OAuthApps` promises, wherever it keeps them. */
export const oauthAppsContract = <E>(where: Layer.Layer<OAuthApps, E>) => {
  layer(where)("the apps of Loft at services", (it) => {
    it.effect("have each its secret, by its ID and by what its service knows it by", () =>
      Effect.gen(function* () {
        const apps = yield* OAuthApps;
        const app = appAt();
        const id = yield* apps.create(app);
        const { service, address, clientId } = app;
        const opened = { id, service, address, clientId, callback: null };
        const client = { id: clientId, secret: app.secret };
        expect(yield* apps.get(id)).toEqual({ ...opened, client });
        expect(yield* apps.knownAs(app)).toEqual({ ...opened, client });
        for (const other of [{ clientId: "x" }, { service: ServiceId.make("x") }, { address: "https://x.example" }]) {
          expect(yield* apps.knownAs({ ...app, ...other })).toBeUndefined();
        }
        const open = yield* apps.create(appAt({ secret: null }));
        expect((yield* apps.get(open))?.client.secret).toBeNull();
        const listed = yield* apps.list;
        expect(listed.find((one) => one.id === id)).toEqual({ ...opened, name: null, hasSecret: true });
        expect(listed.find((one) => one.id === open)?.hasSecret).toBe(false);
      }),
    );

    it.effect("are known to a service once, and made under the ID that is given", () =>
      Effect.gen(function* () {
        const apps = yield* OAuthApps;
        const [app, newId] = [appAt(), crypto.randomUUID()];
        expect(yield* apps.create(app, newId)).toBe(newId);
        expect(yield* Effect.flip(apps.create({ ...app, name: "Another" }))).toMatchObject({
          reason: { _tag: "NameTaken" },
        });
        const elsewhere = { ...app, address: ServiceAddress.make("https://other.example") };
        expect(yield* apps.create(elsewhere)).not.toBe(newId);
      }),
    );

    it.effect("change in what is said, and are gone once they are removed", () =>
      Effect.gen(function* () {
        const apps = yield* OAuthApps;
        const app = appAt({ name: "Ours", callback: "https://elsewhere.example/back" });
        const id = yield* apps.create(app);
        yield* apps.change({ id, secret: Redacted.make("newer") });
        expect(yield* apps.get(id)).toMatchObject({
          callback: app.callback,
          client: { secret: Redacted.make("newer") },
        });
        yield* apps.change({ id, name: "Mine", callback: null });
        expect((yield* apps.list).find((one) => one.id === id)).toMatchObject({ name: "Mine", callback: null });
        expect((yield* apps.get(id))?.client.secret).toEqual(Redacted.make("newer"));
        yield* apps.remove(id);
        expect([yield* apps.get(id), yield* apps.knownAs(app)]).toEqual([undefined, undefined]);
        expect(yield* Effect.flip(apps.change({ id, name: "Gone" }))).toMatchObject({ _tag: "NotFound" });
      }),
    );
  });
};
