import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { SessionId } from "@loft/domain/Auth";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Password from "effect/crypto/Password";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import { AttemptStoreTest } from "../src/auth/AttemptStoreTest.ts";
import { Auth } from "../src/auth/Auth.ts";
import type { Issued } from "../src/auth/Auth.ts";
import { makeAuth } from "../src/auth/AuthLive.ts";
import { OwnerStore } from "../src/auth/OwnerStore.ts";
import { OwnerStoreTest } from "../src/auth/OwnerStoreTest.ts";
import { issueSetupLink } from "../src/auth/setupLink.ts";
import { DataDirectory } from "../src/site/DataDirectory.ts";
import { makeAuthenticator } from "./support/fakes/authenticator.ts";
import { SecretsHere } from "./support/kits/credentialsHere.ts";
import { ORIGIN, SiteHere, VISITOR as HOME } from "./support/kits/siteHere.ts";

const PASSWORD = "tides at dawn";
const refused = (reason: string) => ({ _tag: "SignInRefused", reason });

const textOf = (password: string | Redacted.Redacted) =>
  typeof password === "string" ? password : Redacted.value(password);

/** How the owner signs in, over a store in memory. Passwords are hashed at once here, as the letters that they are. */
const makeHere = Effect.gen(function* () {
  /** What happens while a password is checked, which takes a while. */
  let meanwhile: Effect.Effect<unknown> = Effect.void;
  const Plain = Layer.succeed(Password.Password, {
    hash: (password) => Effect.succeed(`hash of ${textOf(password)}`),
    verify: (password, hash) => Effect.as(meanwhile, `hash of ${textOf(password)}` === hash),
    needsRehash: () => Effect.succeed(false),
  });
  const node = Layer.merge(NodeServices.layer, NodeCrypto.layer);
  const Folder = Layer.effect(
    DataDirectory,
    Effect.gen(function* () {
      return { path: yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({ prefix: "loft-sign-in-" }) };
    }),
  );
  const context = yield* Layer.build(
    Layer.effect(Auth, makeAuth()).pipe(
      Layer.provideMerge(
        Layer.mergeAll(OwnerStoreTest, AttemptStoreTest, SecretsHere, Plain, WithoutDatabase, Folder, SiteHere),
      ),
      Layer.provideMerge(node),
    ),
  );
  const auth = Context.get(context, Auth);
  /** The secret of a new link, as somebody with the server's files makes one. */
  const link = (lasts?: Duration.Duration) =>
    Effect.map(Effect.provideContext(issueSetupLink(lasts), context), (text) => text.split("#setup=")[1] ?? "");
  const identify = ({ secret }: Issued) => auth.identify("Browser", Redacted.value(secret), HOME);
  return {
    auth,
    store: Context.get(context, OwnerStore),
    link,
    identify,
    idOf: (session: Issued) =>
      Effect.flatMap(identify(session), (found) =>
        found?._tag === "Session" ? Effect.succeed(found.id) : Effect.die(new Error("Nobody is signed in by it")),
      ),
    setUp: (password = PASSWORD) =>
      Effect.flatMap(link(Duration.hours(1)), (secret) => auth.setUp({ secret, password }, HOME)),
    while: (effect: Effect.Effect<unknown>) =>
      Effect.sync(() => {
        meanwhile = effect;
      }),
  };
});

it.effect("sets the password once with a link, which is over after its time, and signs everybody out", () =>
  Effect.gen(function* () {
    const { auth, identify, link, setUp } = yield* makeHere;
    expect(yield* auth.status("loft.example.com")).toEqual({ password: false, passkeys: false });
    expect(yield* Effect.flip(auth.signIn({ password: PASSWORD }, HOME))).toMatchObject(refused("NoPassword"));
    expect(yield* Effect.flip(auth.setUp({ secret: "no", password: PASSWORD }, HOME))).toMatchObject(
      refused("SetupLink"),
    );
    const secret = yield* link();
    const first = yield* auth.setUp({ secret, password: PASSWORD }, HOME);
    expect(yield* identify(first)).toMatchObject({ _tag: "Session" });
    expect((yield* auth.status("loft.example.com")).password).toBe(true);
    const again = auth.setUp({ secret, password: "somebody else's" }, HOME);
    expect(yield* Effect.flip(again)).toMatchObject(refused("SetupLink"));

    // That of another server, which has started without a password too.
    const other = yield* link();
    expect(yield* Effect.flip(auth.setUp({ secret: other, password: "theirs" }, HOME))).toMatchObject(
      refused("SetupLink"),
    );

    const late = yield* link(Duration.hours(1));
    yield* TestClock.adjust("61 minutes");
    expect(yield* Effect.flip(auth.setUp({ secret: late, password: "too late" }, HOME))).toMatchObject(
      refused("SetupLink"),
    );
    yield* auth.signIn({ password: PASSWORD }, HOME);
    yield* setUp("another one");
    expect(yield* identify(first)).toBeUndefined();
    expect(yield* auth.sessions).toHaveLength(1);
    expect(yield* Effect.flip(auth.signIn({ password: PASSWORD }, HOME))).toMatchObject(refused("Password"));
  }),
);

it.effect("takes a password however its letters are typed", () =>
  Effect.gen(function* () {
    const { auth, setUp } = yield* makeHere;
    yield* setUp("caf\u00e9 at the pier");
    yield* auth.signIn({ password: "cafe\u0301 at the pier" }, HOME);
  }),
);

it.effect("lets nobody in by a password, and changes none by it, that was reset while it was checked", () =>
  Effect.gen(function* () {
    const { auth, idOf, setUp, store, while: whileChecked } = yield* makeHere;
    const session = yield* idOf(yield* setUp("old"));
    const reset = Effect.andThen(store.setPassword("hash of new"), store.endSessions());
    yield* whileChecked(reset);
    expect(yield* Effect.flip(auth.signIn({ password: "old" }, HOME))).toMatchObject(refused("Password"));
    yield* store.setPassword("hash of old");
    const changing = auth.changePassword({ current: "old", next: "theirs" }, session, HOME);
    expect(yield* Effect.flip(changing)).toMatchObject(refused("Password"));
    expect([yield* store.password, yield* auth.sessions]).toEqual(["hash of new", []]);
  }),
);

it.effect("ends the other sessions with a new password, and a link that nobody has used", () =>
  Effect.gen(function* () {
    const { auth, identify, idOf, link, setUp } = yield* makeHere;
    const [mine, other] = [yield* setUp(), yield* auth.signIn({ password: PASSWORD }, HOME)];
    const secret = yield* link(Duration.hours(1));
    const current = yield* idOf(mine);
    const wrong = auth.changePassword({ current: "a guess", next: "theirs" }, current, HOME);
    expect(yield* Effect.flip(wrong)).toMatchObject(refused("Password"));
    expect(yield* identify(other)).toBeDefined();
    yield* auth.changePassword({ current: PASSWORD, next: "the next one" }, current, HOME);
    expect([yield* identify(mine), yield* identify(other)]).toEqual([
      { _tag: "Session", id: current, until: expect.any(Number) },
      undefined,
    ]);
    expect(yield* Effect.flip(auth.setUp({ secret, password: "theirs" }, HOME))).toMatchObject(refused("SetupLink"));
    yield* auth.signIn({ password: "the next one" }, HOME);
  }),
);

it.effect("says at once to what goes on by a session that it was ended, and within a minute that it is over", () =>
  Effect.gen(function* () {
    const { auth, idOf, setUp } = yield* makeHere;
    const following = Effect.fnUntraced(function* (session: Issued) {
      const id = yield* idOf(session);
      return {
        id,
        end: yield* Effect.forkChild(auth.ended({ _tag: "Session", id, until: Infinity }), { startImmediately: true }),
      };
    });
    const [first, second] = [
      yield* following(yield* setUp()),
      yield* following(yield* auth.signIn({ password: PASSWORD }, HOME)),
    ];
    yield* auth.endSession(first.id);
    yield* Fiber.join(first.end);
    yield* TestClock.adjust("29 days");
    expect(second.end.pollUnsafe()).toBeUndefined();
    yield* TestClock.adjust("25 hours");
    yield* Fiber.join(second.end);
    // One that never was is over too.
    yield* auth.ended({ _tag: "Session", id: SessionId.make("nobody's"), until: Infinity });
  }),
);

it.effect("holds strangers up who guess, and not who comes from where the owner is signed in", () =>
  Effect.gen(function* () {
    const { auth, setUp } = yield* makeHere;
    yield* setUp();
    const guess = (address: string) =>
      Effect.flip(auth.signIn({ password: "a guess" }, { ...HOME, address: `198.51.100.${address}` }));
    const all = yield* Effect.forEach(
      Array.from({ length: 51 }, (_, index) => String(index + 1)),
      guess,
    );
    expect(all.filter(({ _tag }) => _tag === "SignInRefused")).toHaveLength(50);
    expect(all.at(-1)).toMatchObject({ _tag: "TooManyAttempts" });
    yield* auth.signIn({ password: PASSWORD }, HOME);
  }),
);

it.effect("signs in with a passkey once for each answer, on the page that it was made for", () =>
  Effect.gen(function* () {
    const { auth, setUp } = yield* makeHere;
    yield* setUp();
    const authenticator = yield* makeAuthenticator({ counts: false });
    const create = (origin: string) => Effect.flatMap(auth.challenge, (given) => authenticator.create(given, origin));
    const get = (origin = ORIGIN) => Effect.flatMap(auth.challenge, (given) => authenticator.get(given, origin));
    const no = refused("Passkey");
    expect(yield* Effect.flip(auth.signInWithPasskey(yield* get(), ORIGIN, HOME))).toMatchObject(no);
    const elsewhere = { name: "Key", credential: yield* create("https://evil.example") };
    expect(yield* Effect.flip(auth.addPasskey(elsewhere, ORIGIN))).toMatchObject(no);
    // A challenge that Loft did not make.
    const made = yield* auth.challenge;
    const altered = `${made.slice(0, 20)}${made[20] === "A" ? "B" : "A"}${made.slice(21)}`;
    const unasked = { name: "Key", credential: yield* authenticator.create(altered, ORIGIN) };
    expect(yield* Effect.flip(auth.addPasskey(unasked, ORIGIN))).toMatchObject(no);
    expect(yield* auth.passkeys).toEqual([]);
    yield* auth.addPasskey({ name: "Key", credential: yield* create(ORIGIN) }, ORIGIN);
    expect((yield* auth.status("loft.example.com")).passkeys).toBe(true);
    expect((yield* auth.status("other.example.com")).passkeys).toBe(false);

    const answer = yield* get();
    yield* auth.signInWithPasskey(answer, ORIGIN, HOME);
    // Again, as somebody who saw it would send it.
    expect(yield* Effect.flip(auth.signInWithPasskey(answer, ORIGIN, HOME))).toMatchObject(no);
    const onEvil = yield* get("https://evil.example");
    expect(yield* Effect.flip(auth.signInWithPasskey(onEvil, ORIGIN, HOME))).toMatchObject(no);
    const late = yield* get();
    yield* TestClock.adjust("6 minutes");
    expect(yield* Effect.flip(auth.signInWithPasskey(late, ORIGIN, HOME))).toMatchObject(no);
    const forged = yield* Effect.flatMap(auth.challenge, (given) =>
      Effect.flatMap(makeAuthenticator({ counts: false }), (other) => other.get(given, ORIGIN)),
    );
    const pretending = { ...forged, id: answer.id, rawId: answer.rawId };
    expect(yield* Effect.flip(auth.signInWithPasskey(pretending, ORIGIN, HOME))).toMatchObject(no);

    const [passkey] = yield* auth.passkeys;
    yield* auth.removePasskey((yield* Effect.fromNullishOr(passkey)).id);
    expect(yield* Effect.flip(auth.signInWithPasskey(yield* get(), ORIGIN, HOME))).toMatchObject(no);
  }),
);

it.effect("does not take a passkey whose counter went back, which a copied authenticator has", () =>
  Effect.gen(function* () {
    const { auth, setUp } = yield* makeHere;
    yield* setUp();
    const authenticator = yield* makeAuthenticator({ counts: true });
    const credential = yield* Effect.flatMap(auth.challenge, (given) => authenticator.create(given, ORIGIN));
    yield* auth.addPasskey({ name: "Key", credential }, ORIGIN);
    const get = Effect.flatMap(auth.challenge, (given) => authenticator.get(given, ORIGIN));
    const [earlier, later] = [yield* get, yield* get];
    const proof = { _tag: "Passkey", answer: later } as const;
    yield* auth.prove(proof, ORIGIN, HOME);
    expect(yield* Effect.flip(auth.signInWithPasskey(earlier, ORIGIN, HOME))).toMatchObject(refused("Passkey"));
  }),
);
