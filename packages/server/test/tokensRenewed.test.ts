import { OAuthAppId, ServiceId } from "@loft/domain/Connection";
import { credentialRefOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import { Credentials } from "../src/credentials/Credentials.ts";
import { makeCredentials } from "../src/credentials/CredentialsLive.ts";
import { CredentialStore } from "../src/credentials/CredentialStore.ts";
import type { OAuthClientSecret } from "../src/credentials/OAuthApps.ts";
import type { CredentialValue, OAuthValue, ServiceGrant } from "../src/credentials/value.ts";
import { credentialsHere } from "./support/kits/credentialsHere.ts";

const HOUR = 3_600_000;
const REF = credentialRefOf("octo");
const NAMED = { ref: REF, description: "", zones: NO_ZONE } as const;
const CLIENT: OAuthClientSecret = { id: "loft-client", secret: Redacted.make("client/secret+1") };
const GRANT: ServiceGrant = {
  service: ServiceId.make("octo"),
  address: "https://octo.example",
  tokenUrl: "https://octo.example/token",
  clientId: CLIENT.id,
  secretIn: "post",
  rotates: true,
};
const signedIn = (more: Partial<OAuthValue> = {}, grant: Partial<ServiceGrant> = {}): OAuthValue => ({
  _tag: "OAuth",
  accessToken: Redacted.make("access-0"),
  refreshToken: Redacted.make("refresh-0"),
  expiresAt: HOUR,
  renewal: { _tag: "Service", grant: { ...GRANT, ...grant }, over: null },
  ...more,
});
const accessOf = (value: CredentialValue) => (value._tag === "OAuth" ? Redacted.value(value.accessToken) : "");

interface Asked {
  readonly url: string;
  readonly authorization: string | undefined;
  readonly form: Readonly<Record<string, string>>;
}

/** A service that gives the tokens `access-1`, `access-2` and so on for an hour each, and Loft with a sign-in to it. */
const start = Effect.fnUntraced(function* <A, E>(
  value: OAuthValue,
  use: (here: {
    readonly credentials: Credentials["Service"];
    readonly asked: ReadonlyArray<Asked>;
    readonly now: {
      answer: (count: number) => Effect.Effect<Response>;
      client: OAuthClientSecret | undefined;
    };
    readonly current: Effect.Effect<string, unknown>;
    readonly notRenewed: Effect.Effect<string | null | undefined>;
  }) => Effect.Effect<A, E, Effect.Services<ReturnType<typeof makeCredentials>>>,
) {
  const asked: Array<Asked> = [];
  const now = {
    answer: (count: number) =>
      Effect.succeed(
        Response.json({ access_token: `access-${count}`, refresh_token: `refresh-${count}`, expires_in: 3600 }),
      ),
    client: CLIENT as OAuthClientSecret | undefined,
  };
  const http = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const body = request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
      asked.push({
        url: url.href,
        authorization: request.headers["authorization"],
        form: Object.fromEntries(new URLSearchParams(body)),
      });
      return HttpClientResponse.fromWeb(request, yield* now.answer(asked.length));
    }),
  );
  return yield* Effect.gen(function* () {
    const credentials = yield* Credentials;
    yield* credentials.create(NAMED, value);
    return yield* use({
      credentials,
      asked,
      now,
      current: Effect.map(credentials.current(REF), accessOf),
      notRenewed: Effect.map(credentials.list, ([one]) => one?.notRenewed),
    });
  }).pipe(
    Effect.provide(
      credentialsHere({
        http,
        knownAs: (known) =>
          Effect.sync(
            () =>
              now.client && {
                ...known,
                id: OAuthAppId.make("0198c0de-0000-7000-8000-000000000003"),
                client: now.client,
                callback: null,
              },
          ),
      }),
    ),
  );
});

it.effect("renews a token shortly before its end, once for all who ask", () =>
  start(signedIn(), ({ credentials, asked, current }) =>
    Effect.gen(function* () {
      yield* TestClock.adjust("57 minutes");
      expect(yield* current).toBe("access-0");
      expect(asked).toEqual([]);
      yield* TestClock.adjust("90 seconds");
      expect(yield* Effect.all([current, current, current], { concurrency: "unbounded" })).toEqual([
        "access-1",
        "access-1",
        "access-1",
      ]);
      expect(asked).toEqual([
        {
          url: GRANT.tokenUrl,
          authorization: undefined,
          form: {
            grant_type: "refresh_token",
            refresh_token: "refresh-0",
            client_id: CLIENT.id,
            client_secret: "client/secret+1",
          },
        },
      ]);
      expect(yield* credentials.read(REF)).toMatchObject({
        refreshToken: Redacted.make("refresh-1"),
        expiresAt: (yield* Clock.currentTimeMillis) + HOUR,
      });
    }),
  ),
);

it.effect("tells the client's secret in the header where the service wants it there", () =>
  start(signedIn({ expiresAt: 0 }, { secretIn: "basic" }), ({ asked, current }) =>
    Effect.gen(function* () {
      expect(yield* current).toBe("access-1");
      expect(asked).toEqual([
        {
          url: GRANT.tokenUrl,
          authorization: `Basic ${btoa("loft-client:client%2Fsecret%2B1")}`,
          form: { grant_type: "refresh_token", refresh_token: "refresh-0" },
        },
      ]);
    }),
  ),
);

it.effect("gives a token as it is that nobody here can renew", () =>
  start(signedIn({ expiresAt: 0, renewal: { _tag: "Nobody" } }), ({ asked, current }) =>
    Effect.gen(function* () {
      expect(yield* current).toBe("access-0");
      expect(asked).toEqual([]);
    }),
  ),
);

/** The refresh token that is kept where the service gave no other one. */
const keptAfter = (rotates: boolean) =>
  start(signedIn({ expiresAt: 0 }, { rotates }), ({ credentials, now, current }) =>
    Effect.gen(function* () {
      now.answer = (count) => Effect.succeed(Response.json({ access_token: `access-${count}`, expires_in: 3600 }));
      yield* current;
      const kept = yield* credentials.read(REF);
      return kept._tag === "OAuth" ? kept.refreshToken : undefined;
    }),
  );
it.effect("uses a refresh token again only where the service lets it count more than once", () =>
  Effect.gen(function* () {
    expect(yield* keptAfter(false)).toEqual(Redacted.make("refresh-0"));
    expect(yield* keptAfter(true)).toBeNull();
  }),
);

it.effect("asks a person to sign in once the service has said no for good, and the service not again", () =>
  start(signedIn(), ({ asked, now, current }) =>
    Effect.gen(function* () {
      // GitHub says so with HTTP 200.
      now.answer = () => Effect.succeed(Response.json({ error: "bad_refresh_token" }));
      yield* TestClock.adjust("59 minutes");
      // It is good until its end.
      expect(yield* current).toBe("access-0");
      yield* TestClock.adjust("2 minutes");
      const refused = [yield* Effect.flip(current), yield* Effect.flip(current)];
      const detail = expect.stringContaining("octo.example no longer renews this sign-in");
      const signIn = { _tag: "NoToken", reason: "SignIn", detail };
      expect(refused).toMatchObject([signIn, signIn]);
      expect(asked).toHaveLength(1);
    }),
  ),
);

it.effect("tries again the next time where the service was away, and says so to people until then", () =>
  start(signedIn(), ({ now, current, notRenewed }) =>
    Effect.gen(function* () {
      const answers = now.answer;
      now.answer = () => Effect.succeed(new Response("Bad gateway", { status: 502 }));
      yield* TestClock.adjust("59 minutes");
      expect(yield* current).toBe("access-0");
      expect(yield* notRenewed).toContain("octo.example answered with HTTP 502");
      yield* TestClock.adjust("2 minutes");
      expect(yield* Effect.flip(current)).toMatchObject({ _tag: "NoToken", reason: "NotRenewed" });
      now.answer = answers;
      expect(yield* current).toBe("access-3");
      expect(yield* notRenewed).toBeNull();
    }),
  ),
);

it.effect("says what is wrong with the app that it was signed in by, and keeps the refresh token", () =>
  start(signedIn({ expiresAt: 0 }), ({ asked, now, current }) =>
    Effect.gen(function* () {
      const answers = now.answer;
      now.answer = () => Effect.succeed(Response.json({ error: "invalid_client" }, { status: 401 }));
      expect(yield* Effect.flip(current)).toMatchObject({
        reason: "NotRenewed",
        detail: expect.stringContaining("no longer accepts the secret of this OAuth app"),
      });
      now.client = undefined;
      expect(yield* Effect.flip(current)).toMatchObject({
        reason: "NotRenewed",
        detail: expect.stringContaining("no longer exists, or its secret can't be opened"),
      });
      expect(asked).toHaveLength(1);
      Object.assign(now, { answer: answers, client: CLIENT });
      expect(yield* current).toBe("access-2");
      expect(asked.at(-1)?.form["refresh_token"]).toBe("refresh-0");
    }),
  ),
);

it.effect("keeps a token that whoever asked for it does not wait for any more", () =>
  start(signedIn({ expiresAt: 0 }), ({ asked, now, current }) =>
    Effect.gen(function* () {
      const [isAsked, mayAnswer] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      const answers = now.answer;
      now.answer = (count) =>
        Deferred.succeed(isAsked, undefined).pipe(
          Effect.andThen(Deferred.await(mayAnswer)),
          Effect.andThen(answers(count)),
        );
      const asking = yield* Effect.forkChild(current);
      yield* Deferred.await(isAsked);
      yield* Fiber.interrupt(asking);
      yield* Deferred.succeed(mayAnswer, undefined);
      expect(yield* current).toBe("access-1");
      expect(asked).toHaveLength(1);
    }),
  ),
);

const token = (name: string) =>
  signedIn({ accessToken: Redacted.make(name), refreshToken: Redacted.make(`refresh of ${name}`) });

it.effect("never writes a new token over one that a person signed in for meanwhile", () =>
  start(token("old"), ({ credentials }) =>
    Effect.gen(function* () {
      const [isAsked, isWritten] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      const late = yield* Effect.forkChild(
        credentials.renew(REF, token("old"), () =>
          Deferred.succeed(isAsked, undefined).pipe(
            Effect.andThen(Deferred.await(isWritten)),
            Effect.as(token("late")),
          ),
        ),
      );
      yield* Deferred.await(isAsked);
      yield* credentials.write(NAMED, token("by hand"));
      yield* Deferred.succeed(isWritten, undefined);
      expect(accessOf(yield* Fiber.join(late))).toBe("by hand");
      expect(accessOf(yield* credentials.read(REF))).toBe("by hand");
      // Whoever still has the old one gets this one, and nothing is asked for.
      const again = credentials.renew(REF, token("old"), () => Effect.die(new Error("It is there already")));
      expect(accessOf(yield* again)).toBe("by hand");
    }),
  ),
);

it.effect("waits for another server that renews the token, and takes what that got", () =>
  start(token("old"), ({ credentials }) =>
    Effect.gen(function* () {
      const other = yield* makeCredentials();
      const [isAsked, mayAnswer] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      const theirs = yield* Effect.forkChild(
        other.renew(REF, token("old"), () =>
          Deferred.succeed(isAsked, undefined).pipe(
            Effect.andThen(Deferred.await(mayAnswer)),
            Effect.as(token("theirs")),
          ),
        ),
      );
      yield* Deferred.await(isAsked);
      const ours = yield* Effect.forkChild(
        credentials.renew(REF, token("old"), () => Effect.succeed(token("ours"))),
        { startImmediately: true },
      );
      yield* TestClock.adjust("2 seconds");
      expect(ours.pollUnsafe()).toBeUndefined();
      yield* Deferred.succeed(mayAnswer, undefined);
      yield* Fiber.join(theirs);
      yield* TestClock.adjust("1 second");
      expect(accessOf(yield* Fiber.join(ours))).toBe("theirs");
    }),
  ),
);

it.effect("does not renew a token that another server got as this one took its turn", () =>
  start(token("old"), ({ credentials }) =>
    Effect.gen(function* () {
      const store = yield* CredentialStore;
      const late = yield* makeCredentials().pipe(
        Effect.provideService(CredentialStore, {
          ...store,
          claim: (ref) => Effect.andThen(Effect.orDie(credentials.write(NAMED, token("theirs"))), store.claim(ref)),
        }),
      );
      // Its refresh token counts once, and theirs is there.
      const renew = late.renew(REF, token("old"), () => Effect.die(new Error("It is there already")));
      expect(accessOf(yield* renew)).toBe("theirs");
    }),
  ),
);

it.effect("lets the next one try at once after a renewal that failed", () =>
  start(token("old"), ({ credentials }) =>
    Effect.gen(function* () {
      const renew = (ref: CredentialRef, answer: Effect.Effect<OAuthValue, string>) =>
        credentials.renew(ref, token("old"), () => answer);
      expect(yield* Effect.flip(renew(REF, Effect.fail("away")))).toBe("away");
      expect(accessOf(yield* renew(REF, Effect.succeed(token("new"))))).toBe("new");
    }),
  ),
);
