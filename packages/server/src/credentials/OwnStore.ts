import { isOfProject } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { NotFound, Rejected } from "@loft/domain/error";
import { Passkey } from "@loft/domain/Passkey";
import { Site } from "@loft/domain/Site";
import { NO_ZONE } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { atomically } from "@loft/database/statements";
import { codePlace, credentialPlace, passkeyPlace, previousPlace } from "../secrets/places.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { StoreUnavailable } from "./Credentials.ts";
import type { LoginKept, NewCredential, NewHome, SaidCredential } from "./Credentials.ts";
import { CredentialStore, PREVIOUS_LASTS } from "./CredentialStore.ts";
import type { SealedValue } from "./CredentialStore.ts";
import { CredentialValue, KINDS } from "./value.ts";
import type { OAuthValue } from "./value.ts";

const Value = Schema.fromJsonString(CredentialValue);
const encodeValue = Schema.encodeEffect(Value);
const decodeValue = Schema.decodeEffect(Value);
const decodeSite = Schema.decodeUnknownOption(Site);
const PasskeyText = Schema.fromJsonString(Passkey);
const encodePasskey = Schema.encodeEffect(PasskeyText);
const decodePasskey = Schema.decodeUnknownEffect(PasskeyText);
export const sameToken = (one: CredentialValue, other: OAuthValue): boolean =>
  one._tag === "OAuth" &&
  Redacted.value(one.accessToken) === Redacted.value(other.accessToken) &&
  (one.refreshToken === null ? null : Redacted.value(one.refreshToken)) ===
    (other.refreshToken === null ? null : Redacted.value(other.refreshToken));

/** Whether what is kept is still what was to be renewed. */
const isStill = (kept: CredentialValue, before: OAuthValue): boolean =>
  sameToken(kept, before) ||
  // Another server took over a renewal that took too long, and was refused as the refresh token had been spent.
  (kept._tag === "OAuth" &&
    kept.renewal._tag === "Service" &&
    kept.renewal.over !== null &&
    Redacted.value(kept.accessToken) === Redacted.value(before.accessToken));

/** One of a project is in no zone, whatever somebody says who does not know whose it is. */
const zonesFor = (ref: CredentialRef, zones: Zones): Zones => (isOfProject(ref) ? NO_ZONE : zones);

/** What Loft keeps itself: in its database, sealed with the server's key. */
export const makeOwnStore = Effect.fn("makeOwnStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* Secrets;
  const known = yield* KnownSecrets;
  const store = yield* CredentialStore;
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);

  const open = Effect.fnUntraced(function* (ref: CredentialRef, { kind, sealed }: SealedValue) {
    const text = yield* Effect.catchTag(
      secrets.open(sealed, credentialPlace(ref, kind)),
      "SealBroken",
      () =>
        new StoreUnavailable({
          detail: `${ref} can't be opened with this server's \`secrets.key\`. Enter its value again`,
        }),
    );
    const value = yield* Effect.catchTag(
      decodeValue(Redacted.value(text)),
      "SchemaError",
      () => new StoreUnavailable({ detail: `This version of Loft can't read ${ref}. Enter its value again` }),
    );
    known.know(ref, Object.values(value));
    return value;
  });

  const reading = (get: CredentialStore["Service"]["get"]) =>
    Effect.fnUntraced(function* (ref: CredentialRef) {
      const row = yield* get(ref);
      return yield* row === undefined ? new NotFound({ entity: "Credential", id: ref }) : open(ref, row);
    });
  const read = reading(store.get);
  /** The value that is there now, which nobody changes until the transaction ends. */
  const held = reading(store.held);

  const seal = Effect.fnUntraced(function* (ref: CredentialRef, value: CredentialValue) {
    known.know(ref, Object.values(value));
    const text = Redacted.make(yield* Effect.orDie(encodeValue(value)));
    const kind = KINDS[value._tag];
    return { kind, sealed: yield* secrets.seal(text, credentialPlace(ref, kind)) };
  });

  /** Keeps the password that a login has, if this is another one. */
  const keepPrevious = Effect.fnUntraced(function* (ref: CredentialRef, next: CredentialValue) {
    if (next._tag !== "Login") {
      return;
    }
    // One that does not open is lost already.
    const before = Option.getOrUndefined(yield* Effect.option(held(ref)));
    if (
      before?._tag !== "Login" ||
      Redacted.value(before.password) === Redacted.value(next.password) ||
      Redacted.value(before.password) === ""
    ) {
      return;
    }
    yield* store.keepPrevious(ref, yield* secrets.seal(before.password, previousPlace(ref)));
  });

  /** A login under another user name, with the password that it has by now. */
  const renamed = Effect.fnUntraced(function* (ref: CredentialRef, username: string | undefined) {
    if (username === undefined) {
      return undefined;
    }
    const now = yield* Effect.catchTag(held(ref), "StoreUnavailable", Effect.die);
    return now._tag === "Login" ? { ...now, username } : undefined;
  });

  const saveLogin = Effect.fnUntraced(function* (ref: CredentialRef, { sites, code, passkey }: LoginKept) {
    yield* store.keepLogin(ref, {
      ...(sites === undefined ? {} : { sites }),
      ...(code === undefined ? {} : { code: code === null ? null : yield* secrets.seal(code, codePlace(ref)) }),
      ...(passkey === undefined
        ? {}
        : {
            passkey:
              passkey === null
                ? null
                : {
                    sealed: yield* secrets.seal(
                      Redacted.make(yield* Effect.orDie(encodePasskey(passkey))),
                      passkeyPlace(ref),
                    ),
                    createdAt: passkey.createdAt,
                  },
          }),
    });
  });

  return {
    list: store.list.pipe(
      Effect.map((all) =>
        all.map(({ sites, hasCode, previousAt, passkeyAt, projectId, ...one }) => ({
          ...one,
          ...(passkeyAt === null ? {} : { passkeyAt }),
          ...(previousAt === null ? {} : { previousUntil: previousAt + Duration.toMillis(PREVIOUS_LASTS) }),
          ...(one.threadId === null ? {} : { isOfThread: true as const }),
          ...(projectId === null ? {} : { projectId }),
          // One that only a later version knows is none here, and the login is still there.
          ...(one.kind === "login" ? { sites: sites.flatMap((site) => Option.toArray(decodeSite(site))) } : {}),
          ...(hasCode ? { hasCode: true as const } : {}),
        })),
      ),
    ),
    read,
    /** What the codes of a login are made of; nothing if it has none. */
    readCode: Effect.fn("OwnStore.readCode")(function* (ref: CredentialRef) {
      const code = (yield* store.login(ref))?.code ?? null;
      return code === null
        ? undefined
        : yield* Effect.catchTag(
            secrets.open(code, codePlace(ref)),
            "SealBroken",
            () =>
              new StoreUnavailable({
                detail: `The codes of ${ref} can't be opened with this server's \`secrets.key\``,
              }),
          );
    }),
    /** What signs in in the place of its password; nothing if it has none. */
    readPasskey: Effect.fn("OwnStore.readPasskey")(function* (ref: CredentialRef) {
      const passkey = (yield* store.login(ref))?.passkey ?? null;
      if (passkey === null) {
        return undefined;
      }
      const text = yield* Effect.catchTag(
        secrets.open(passkey, passkeyPlace(ref)),
        "SealBroken",
        () =>
          new StoreUnavailable({ detail: `The passkey of ${ref} can't be opened with this server's \`secrets.key\`` }),
      );
      return yield* Effect.catchTag(
        decodePasskey(Redacted.value(text)),
        "SchemaError",
        () => new StoreUnavailable({ detail: `This version of Loft can't read the passkey of ${ref}` }),
      );
    }),
    savePasskey: Effect.fn("OwnStore.savePasskey")(
      (ref: CredentialRef, passkey: Passkey) => saveLogin(ref, { passkey }),
      atomically,
      provideSql,
    ),
    /** The password that it had before the last change; nothing if there was none, or that is long ago. */
    readPrevious: Effect.fn("OwnStore.readPrevious")(function* (ref: CredentialRef) {
      const previous = (yield* store.login(ref))?.previous ?? null;
      return previous === null
        ? undefined
        : yield* Effect.catchTag(
            secrets.open(previous, previousPlace(ref)),
            "SealBroken",
            () =>
              new StoreUnavailable({
                detail: `The previous password of ${ref} can't be opened with this server's \`secrets.key\``,
              }),
          );
    }),
    forgetPrevious: store.forgetPrevious,
    /** Answers with nothing written if there is one of this name. */
    create: Effect.fn("OwnStore.create")(
      function* (
        { ref, description, zones, madeAs, threadId, projectId, login }: NewCredential,
        value: CredentialValue,
      ) {
        const written = yield* store.add({
          ref,
          description,
          zones: zonesFor(ref, zones),
          threadId: threadId ?? null,
          projectId: projectId ?? null,
          madeAs: madeAs ?? null,
          ...(yield* seal(ref, value)),
        });
        if (!written) {
          return false;
        }
        if (login !== undefined) {
          yield* saveLogin(ref, login);
        }
        return true;
      },
      atomically,
      provideSql,
    ),
    /** Of one that is there. Without a value, the one it has stays. */
    write: Effect.fn("OwnStore.write")(
      function* ({ ref, description, zones, login, madeAs }: SaidCredential, said: CredentialValue | undefined) {
        if (said !== undefined) {
          yield* keepPrevious(ref, said);
        }
        const value = said ?? (yield* renamed(ref, login?.username));
        const written = yield* store.change({
          ref,
          description,
          zones: zonesFor(ref, zones),
          ...(value === undefined ? {} : { value: { ...(yield* seal(ref, value)), madeAs: madeAs ?? null } }),
        });
        if (!written) {
          return yield* new NotFound({ entity: "Credential", id: ref });
        }
        if (login !== undefined) {
          yield* saveLogin(ref, login);
        }
        return undefined;
      },
      atomically,
      provideSql,
    ),
    claim: store.claim,
    release: store.release,
    /** Writes the new token only if the old one is still there, and answers whether it was. Ends the turn to renew it. */
    replace: Effect.fn("OwnStore.replace")(
      function* (ref: CredentialRef, before: OAuthValue, after: OAuthValue) {
        if (!isStill(yield* held(ref), before)) {
          return false;
        }
        yield* store.replace(ref, (yield* seal(ref, after)).sealed);
        return true;
      },
      atomically,
      provideSql,
    ),
    /** Keeps why it was not renewed, until there is another token. */
    noteNotRenewed: store.noteNotRenewed,
    keepFor: store.keepFor,
    /** Its value is sealed for its name, and so sealed anew. Answers with nothing changed if that name is taken. */
    move: Effect.fn("OwnStore.move")(
      function* (ref: CredentialRef, { to, projectId, zones, description }: NewHome) {
        const value = yield* held(ref);
        // Whoever renews it now would keep the new token under the old name, where nobody finds it.
        if ((yield* store.claim(ref)) === undefined) {
          return yield* new Rejected({
            reason: { _tag: "Unavailable" },
            detail: "It is being renewed now. Try again in a minute",
          });
        }
        const login = yield* store.login(ref);
        const again = Effect.fnUntraced(function* (
          sealed: Uint8Array | null | undefined,
          placeOf: (ref: CredentialRef) => string,
        ) {
          return sealed === null || sealed === undefined
            ? null
            : yield* secrets.seal(
                yield* Effect.catchTag(
                  secrets.open(sealed, placeOf(ref)),
                  "SealBroken",
                  () => new StoreUnavailable({ detail: `${ref} can't be opened with this server's \`secrets.key\`` }),
                ),
                placeOf(to),
              );
        });
        const isMoved = yield* store.move(ref, {
          to,
          projectId,
          sealed: (yield* seal(to, value)).sealed,
          login: login && {
            code: yield* again(login.code, codePlace),
            passkey: yield* again(login.passkey, passkeyPlace),
            previous: yield* again(login.previous, previousPlace),
          },
        });
        if (!isMoved) {
          return false;
        }
        const { description: before = "" } = (yield* store.list).find((one) => one.ref === to) ?? {};
        yield* store.change({ ref: to, description: description ?? before, zones: zonesFor(to, zones) });
        return true;
      },
      atomically,
      provideSql,
    ),
    remove: store.remove,
  };
});
