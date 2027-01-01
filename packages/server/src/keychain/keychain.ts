import { credentialRefOf, CredentialRef, isKey, OWN_STORE, refInProject } from "@loft/domain/Credential";
import type { CredentialKind } from "@loft/domain/Credential";
import { NotFound, Rejected } from "@loft/domain/error";
import type { CreateCredential, LoginSaid, SaveCredential } from "@loft/domain/Keychain";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { valueOf } from "../credentials/newValue.ts";
import { checkCode } from "../credentials/oneTimeCode.ts";
import { toKeep } from "../credentials/toKeep.ts";
import { KINDS } from "../credentials/value.ts";
import { Projects } from "../projects/Projects.ts";
import { makeMoving } from "./moving.ts";
import { makeUsers } from "./users.ts";

/** What people do with credentials. */
export const makeKeychain = Effect.fn("makeKeychain")(function* () {
  const catalog = yield* Catalog;
  const credentials = yield* Credentials;
  const connections = yield* EnvironmentConnections;
  const places = yield* CredentialPlaces;
  const projects = yield* Projects;
  const { move, tryMove } = yield* makeMoving();
  const { choosing } = yield* makeUsers();

  const find = (ref: CredentialRef) =>
    Effect.map(credentials.list, (all) => all.find((credential) => credential.ref === ref));
  const existing = Effect.fnUntraced(function* (ref: CredentialRef) {
    return (yield* find(ref)) ?? (yield* new NotFound({ entity: "Credential", id: ref }));
  });
  const readable = (ref: CredentialRef) =>
    Effect.catchTag(credentials.read(ref), "StoreUnavailable", ({ message }) =>
      Effect.fail(new Rejected({ reason: { _tag: "Unavailable" }, detail: message })),
    );
  /** Environments that are reached with it. */
  const reachedWith = (ref: CredentialRef) =>
    Effect.map(catalog.credentialUsers, (all) => all.filter((user) => user.ref === ref));

  /** What is said of a login, as it is kept. */
  const loginOf = Effect.fnUntraced(function* (kind: CredentialKind, said: LoginSaid | undefined) {
    if (said === undefined) {
      return undefined;
    }
    if (kind !== "login") {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "Only logins can have sites and codes" });
    }
    const { sites, code, passkey } = said;
    return { sites, passkey, code: typeof code === "string" ? yield* checkCode(code) : code };
  });
  /** Whether it is a login with another user name. One that does not open can only be written anew. */
  const isOther = Effect.fnUntraced(function* (ref: CredentialRef, username: string) {
    const value = yield* readable(ref);
    return value._tag === "Login" && value.username !== username;
  });

  /** Makes one that a place of a plugin keeps. Its zones are those of the place. */
  const createIn = Effect.fnUntraced(function* ({
    store,
    name,
    description,
    value: input,
    login: said,
  }: CreateCredential) {
    const place = (yield* places.writable()).find((one) => one.name === store);
    if (place === undefined) {
      return yield* new NotFound({ entity: "Store", id: store });
    }
    const ref = CredentialRef.make(`${store}/${name}`);
    if ((yield* places.placed).some((one) => one.ref === ref)) {
      return yield* new Rejected({
        reason: { _tag: "NameTaken" },
        detail: `There is a credential called ${ref} already`,
      });
    }
    const value = yield* valueOf(ref, input);
    const { sites, code } = (yield* loginOf(KINDS[value._tag], said)) ?? {};
    const kept = yield* toKeep({ ref, title: description || name, sites, code: code ?? undefined }, value);
    if (kept === undefined) {
      return yield* new Rejected({
        reason: { _tag: "Invalid" },
        detail: `${place.title} keeps no credential of this kind`,
      });
    }
    yield* Effect.catchTag(
      place.writing.add(kept),
      "PlaceClosed",
      ({ message }) => new Rejected({ reason: { _tag: "Unavailable" }, detail: message }),
    );
    return ref;
  });

  return {
    /** Of what plugins keep, the keys alone: people choose them where Loft's own can be chosen. */
    list: Effect.gen(function* () {
      const placed = (yield* places.placed).filter(({ kind }) => isKey(kind));
      return {
        stores: [OWN_STORE, ...(yield* places.writable()).map(({ name }) => name)],
        credentials: [...(yield* credentials.list), ...placed],
      };
    }),
    create: Effect.fn("Keychain.create")(function* (input: CreateCredential, newId?: string) {
      const { projectId } = input;
      if (input.store !== OWN_STORE) {
        return yield* projectId === undefined
          ? createIn(input)
          : new Rejected({ reason: { _tag: "Invalid" }, detail: "Only Loft itself can keep one for a project" });
      }
      if (projectId !== undefined) {
        yield* projects.get(projectId);
      }
      const ref = projectId === undefined ? credentialRefOf(input.name) : refInProject(input.name, projectId);
      const value = yield* valueOf(ref, input.value);
      const { description, zones } = input;
      const login = yield* loginOf(KINDS[value._tag], input.login);
      yield* credentials.create({ ref, description, zones, projectId, madeAs: newId, login }, value);
      return ref;
    }),
    madeAs: credentials.madeAs,
    update: Effect.fn("Keychain.update")(function* (
      ref: CredentialRef,
      { description, zones, value: input, login: said }: SaveCredential,
      newId?: string,
    ) {
      const { kind } = yield* existing(ref);
      // Another password or key would be made for it.
      if (newId !== undefined && (yield* credentials.madeAs(newId)) === ref) {
        return undefined;
      }
      const login = yield* loginOf(kind, said);
      const value = input === undefined ? undefined : yield* valueOf(ref, input);
      const username = value === undefined ? said?.username : undefined;
      const isRenamed = username !== undefined && (yield* isOther(ref, username));
      if (value !== undefined && KINDS[value._tag] !== kind) {
        return yield* new Rejected({
          reason: { _tag: "Invalid" },
          detail: "The kind of a credential can't be changed",
        });
      }
      yield* credentials.write(
        { ref, description, zones, login: isRenamed ? { ...login, username } : login, madeAs: newId },
        value,
      );
      if (value !== undefined || isRenamed) {
        // They sign in with the new one from now on.
        yield* Effect.forEach(yield* reachedWith(ref), ({ id }) => connections.forget(id), { discard: true });
      }
      return undefined;
    }),
    tryMove,
    move,
    remove: Effect.fn("Keychain.remove")(function* (ref: CredentialRef) {
      const holding = (yield* choosing).flatMap(([used, { holdsIt, kind, name }]) =>
        used === ref && holdsIt ? [`${kind} ${name}`] : [],
      );
      if (holding.length > 0) {
        return yield* new Rejected({
          reason: { _tag: "InUse" },
          detail: `${holding.join(", ")} still needs it. Choose another credential there first, or remove what needs it.`,
        });
      }
      yield* credentials.remove(ref);
      return undefined;
    }),
    publicKey: Effect.fn("Keychain.publicKey")(function* (ref: CredentialRef) {
      const placed = (yield* places.placed).find((one) => one.ref === ref)?.publicKey;
      if (placed !== undefined) {
        return placed;
      }
      const value = yield* readable(ref);
      if (value._tag === "Age") {
        return value.recipient;
      }
      return value._tag === "Ssh" || value._tag === "Gpg"
        ? value.publicKey
        : yield* new NotFound({ entity: "Credential", id: ref });
    }),
  };
});
