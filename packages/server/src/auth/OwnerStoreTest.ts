import { PasskeyId, SessionId } from "@loft/domain/Auth";
import type { Passkey, Session } from "@loft/domain/Auth";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { OwnerStore } from "./OwnerStore.ts";
import type { AddedPasskey } from "./OwnerStore.ts";

const MINUTE = 60_000;

type KeptSession = Omit<Session, "current"> & { readonly hash: string };
type KeptPasskey = Passkey & AddedPasskey;

/** `OwnerStore` in memory. */
export const OwnerStoreTest = Layer.sync(OwnerStore, () => {
  let password: string | undefined;
  let developerMode: boolean | undefined;
  let sessions: ReadonlyArray<KeptSession> = [];
  let passkeys: ReadonlyArray<KeptPasskey> = [];
  const used = new Set<string>();
  const good = Effect.map(Clock.currentTimeMillis, (now) => sessions.filter(({ expiresAt }) => expiresAt > now));
  const isAmong = (isIt: (session: KeptSession) => boolean) => Effect.map(good, (all) => all.some(isIt));

  return OwnerStore.of({
    password: Effect.sync(() => password),
    setPassword: (hash) =>
      Effect.sync(() => {
        password = hash;
      }),
    addPassword: (hash) =>
      Effect.sync(() => {
        const isFirst = password === undefined;
        password ??= hash;
        return isFirst;
      }),
    holdsPassword: (hash) => Effect.sync(() => password === hash),
    developerMode: Effect.sync(() => developerMode),
    setDeveloperMode: (isOn) =>
      Effect.sync(() => {
        developerMode = password === undefined ? undefined : isOn;
      }),

    addSession: ({ hash, address, userAgent, device, expiresAt }) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const id = SessionId.make(crypto.randomUUID());
        const added = {
          id,
          hash,
          address,
          userAgent,
          device,
          createdAt: now,
          seenAt: now,
          expiresAt: expiresAt.getTime(),
        };
        sessions = [added, ...(yield* good)];
      }),
    sessions: Effect.map(good, (all) =>
      all
        .toSorted((one, other) => other.seenAt - one.seenAt || other.createdAt - one.createdAt)
        .map(({ hash: _hash, ...session }) => session),
    ),
    session: Effect.fnUntraced(function* (hash, of) {
      const now = yield* Clock.currentTimeMillis;
      const found = (yield* good).find((one) => one.hash === hash && (one.device !== null) === (of === "App"));
      return found && { id: found.id, isStale: found.seenAt < now - MINUTE, expiresAt: found.expiresAt };
    }),
    hasSession: (id) => isAmong((one) => one.id === id),
    isSignedInAt: (address) => isAmong((one) => one.address === address),
    seeSession: (id, { address, userAgent }) =>
      Effect.map(Clock.currentTimeMillis, (seenAt) => {
        sessions = sessions.map((one) => (one.id === id ? { ...one, address, userAgent, seenAt } : one));
      }),
    endSession: (id) =>
      Effect.sync(() => {
        sessions = sessions.filter((one) => one.id !== id);
      }),
    endSessions: (but) =>
      Effect.sync(() => {
        sessions = sessions.filter(({ id }) => id === but);
      }),

    passkeys: Effect.sync(() =>
      passkeys.map(({ publicKey: _publicKey, counter: _counter, ...passkey }): Passkey => passkey),
    ),
    addPasskey: (added) =>
      Effect.flatMap(Clock.currentTimeMillis, (createdAt) => {
        if (passkeys.some(({ credential }) => credential === added.credential)) {
          return Effect.die(new Error("There is a passkey of this credential"));
        }
        passkeys = [...passkeys, { ...added, id: PasskeyId.make(crypto.randomUUID()), createdAt, usedAt: null }];
        return Effect.void;
      }),
    removePasskey: (id) =>
      Effect.sync(() => {
        passkeys = passkeys.filter((one) => one.id !== id);
      }),
    passkey: (credential, host) =>
      Effect.sync(() => {
        const found = passkeys.find((one) => one.credential === credential && one.host === host);
        return found && { publicKey: found.publicKey, counter: found.counter };
      }),
    countPasskey: (credential, counter) =>
      Effect.map(Clock.currentTimeMillis, (usedAt) => {
        const found = passkeys.find((one) => one.credential === credential);
        if (found === undefined || !(found.counter < counter || (found.counter === 0 && counter === 0))) {
          return false;
        }
        passkeys = passkeys.map((one) => (one === found ? Object.assign({}, one, { counter, usedAt }) : one));
        return true;
      }),
    useChallenge: (hash) =>
      Effect.sync(() => {
        const isNew = !used.has(hash);
        used.add(hash);
        return isNew;
      }),
  });
});
