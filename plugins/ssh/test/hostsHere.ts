import * as NodeServices from "@effect/platform-node/NodeServices";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CredentialRef } from "@loft/domain/Credential";
import type { CredentialKind } from "@loft/domain/Credential";
import type { TerminalId } from "@loft/domain/Terminal";
import { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Folder } from "@loft/plugin/server/Folder";
import { CredentialMissing, Keychain } from "@loft/plugin/server/Keychain";
import type { KeyAgent } from "@loft/plugin/server/Keychain";
import { SshPlaces } from "@loft/plugin/server/SshPlaces";
import { Terminals } from "@loft/plugin/server/Terminals";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { SaveHost } from "../src/Host.ts";
import { ConnectionsLive } from "../src/server/ConnectionsLive.ts";
import { HostFilesLive } from "../src/server/HostFilesLive.ts";
import { HostsLive } from "../src/server/HostsLive.ts";
import { HostStoreTest } from "../src/server/HostStoreTest.ts";
import { ShellsLive } from "../src/server/ShellsLive.ts";
import { WaysLive } from "../src/server/WaysLive.ts";

export const PIER = ZoneId.make("5a0b9f0e-6d1c-4a51-9d0c-1f3a7b0c2d01");
export const HARBOUR = ZoneId.make("5a0b9f0e-6d1c-4a51-9d0c-1f3a7b0c2d02");

interface Kept {
  readonly kind: CredentialKind;
  readonly zones: Zones;
  readonly password: string;
  /** Of a key. */
  readonly agent?: KeyAgent;
}
const keychain = new Map<CredentialRef, Kept>();
/** Puts one into the keychain, in no zone if none is said. */
export const kept = (name: string, more: Partial<Kept> = {}): CredentialRef => {
  const ref = CredentialRef.make(`loft/${name}`);
  keychain.set(ref, { kind: "login", zones: NO_ZONE, password: "", ...more });
  return ref;
};
const find = (ref: CredentialRef) =>
  Effect.suspend(() => {
    const found = keychain.get(ref);
    return found === undefined
      ? Effect.fail(new CredentialMissing({ ref, detail: "It is gone" }))
      : Effect.succeed(found);
  });

/** What was said of hosts to who has the settings. */
export const said: Array<string> = [];
/** The names of environments on hosts, by the IDs of these. */
export const environments = new Map<string, ReadonlyArray<string>>();
/** The terminals that there are, and what was to run in each. */
export const terminals = new Map<TerminalId, { readonly command: string }>();

const LoftHere = Layer.mergeAll(
  Layer.mock(Keychain, {
    about: find,
    agent: (ref) => Effect.flatMap(find(ref), ({ agent }) => Effect.fromNullishOr(agent).pipe(Effect.orDie)),
    read: (ref) =>
      Effect.map(find(ref), ({ password }) => ({
        token: Redacted.make(password),
        username: "deploy",
        connection: null,
      })),
  }),
  Layer.mock(Equipment, {
    renamed: ({ kind, name }, next) => Effect.sync(() => void said.push(`${kind}/${name} is ${next}`)),
    forget: ({ kind, name }) => Effect.sync(() => void said.push(`${kind}/${name} is gone`)),
  }),
  Layer.mock(SshPlaces, {
    renew: Effect.void,
    environmentsOf: (row) => Effect.sync(() => environments.get(row) ?? []),
  }),
  Layer.succeed(Terminals, {
    open: ({ id, command }) => Effect.sync(() => void terminals.set(id, { command })),
    get: (id) => Effect.sync(() => (terminals.has(id) ? { state: "running", exitCode: null } : undefined)),
    close: (id) => Effect.sync(() => void terminals.delete(id)),
  }),
  Layer.effect(
    Folder,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      // Signs that mean something in a config, and to a shell.
      const path = `${yield* fs.makeTempDirectoryScoped()}/it's 100%h`;
      yield* fs.makeDirectory(path);
      return { path: Effect.succeed(path) };
    }),
  ),
  Digest.layerWebCrypto,
  SecureRandom.layerWebCrypto,
  WithoutDatabase,
).pipe(Layer.provideMerge(NodeServices.layer));

/** Hosts over a store in memory. `ssh` is that of this computer. */
export const HostsHere = Layer.merge(ShellsLive, HostFilesLive).pipe(
  Layer.provideMerge(ConnectionsLive),
  Layer.provideMerge(HostsLive),
  Layer.provideMerge(WaysLive),
  Layer.provideMerge(HostStoreTest),
  Layer.provideMerge(LoftHere),
);

export const wanted = (name: string, more: Partial<SaveHost> = {}): SaveHost => ({
  id: null,
  name,
  address: "10.0.4.11",
  port: 22,
  user: "deploy",
  credential: null,
  jumpIds: [],
  group: null,
  about: "",
  zones: onlyIn(PIER),
  ...more,
});
