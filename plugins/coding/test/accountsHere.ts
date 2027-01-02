import { CredentialRef } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { makeAdded } from "@loft/plugin/Opening";
import { Checkouts } from "@loft/plugin/server/Checkouts";
import { Environments } from "@loft/plugin/server/Environments";
import { CredentialMissing, Keychain } from "@loft/plugin/server/Keychain";
import type { KeychainUses } from "@loft/plugin/server/Keychain";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import { Projects } from "@loft/plugin/server/Projects";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { Work } from "@loft/plugin/server/Work";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { Accounts } from "../src/contract/Accounts.ts";
import type { Account } from "../src/contract/Forge.ts";
import { AccountsLive } from "../src/server/AccountsLive.ts";
import { CheckoutChanges } from "../src/server/CheckoutChanges.ts";
import { Clones } from "../src/server/Clones.ts";
import { Forges } from "../src/server/Forges.ts";
import { ForgesLive } from "../src/server/ForgesLive.ts";
import { LinkStoreTest } from "../src/server/LinkStoreTest.ts";
import { StartedRunsTest } from "../src/server/StartedRunsTest.ts";
import { Links } from "../src/server/Links.ts";
import { Mine } from "../src/server/Mine.ts";
import { makeLinks } from "../src/server/LinksLive.ts";
import { Repositories } from "../src/server/Repositories.ts";
import { RepositoriesLive } from "../src/server/RepositoriesLive.ts";
import { idleAccounts } from "../src/server/accountInstances.ts";
import { tools } from "../src/server/tools.ts";
import { FORGE_ADDRESS, adapter } from "../src/testing/fakeForge.ts";

const { kind } = adapter.forge;

type Credentials = Map<CredentialRef, { readonly token: string; readonly isFor: ReadonlyArray<ProjectId> }>;

/**
 * Accounts and what they may do in repositories as they are, over the tables of the plugin. What Loft has for them is made
 * up: a keychain, which projects a credential is for, and what a person has turned off.
 */
export const makeAccountsHere = Effect.fn("makeAccountsHere")(function* (credentials: Credentials = new Map()) {
  const host = yield* makePluginHost("coding");
  const uses = yield* makeAdded<KeychainUses>();
  const off = new Set<string>();

  const Around = Layer.mergeAll(
    Layer.mock(Checkouts, {}),
    StartedRunsTest,
    Layer.mock(Keychain, {
      add: uses.add,
      read: (ref) =>
        Effect.suspend(() => {
          const found = credentials.get(ref);
          return found === undefined
            ? Effect.fail(new CredentialMissing({ ref, detail: "It is gone" }))
            : Effect.succeed({ token: Redacted.make(found.token), username: null, connection: null });
        }),
      isFor: (ref, id) => Effect.sync(() => credentials.get(ref)?.isFor.includes(id) === true),
    }),
    Layer.mock(TurnedOff, { has: (row) => Effect.sync(() => off.has(row)) }),
    Layer.mock(CheckoutChanges, {}),
    Layer.mock(Projects, {}),
    Layer.mock(ProjectFiles, {}),
    Layer.mock(Environments, {}),
    Layer.mock(Clones, {}),
    Layer.mock(Work, {}),
  );
  const context = yield* Layer.build(
    Layer.mergeAll(tools, idleAccounts).pipe(
      Layer.provideMerge(Layer.effect(Links, makeLinks())),
      Layer.provide([LinkStoreTest, Layer.mock(Mine, { note: () => Effect.void, changed: () => Effect.void })]),
      Layer.provideMerge(RepositoriesLive),
      Layer.provideMerge(AccountsLive),
      Layer.provide(
        Layer.effectDiscard(
          Effect.flatMap(Forges, ({ take }) =>
            take(adapter, { id: PluginId.make(kind), name: "Fake", tell: () => Effect.void }),
          ),
        ).pipe(Layer.provideMerge(ForgesLive)),
      ),
      Layer.provide(Around),
      Layer.provide(host.layer),
    ),
  );
  const accounts = Context.get(context, Accounts);

  /** Loft offers a project the accounts whose credential is for it, and none that is off. */
  const offer = Effect.fnUntraced(function* (id: ProjectId) {
    const all = yield* accounts.list;
    yield* host.equip(
      id,
      ...all.flatMap(({ id: row, name, credential }) =>
        credentials.get(credential)?.isFor.includes(id) === true && !off.has(row)
          ? [{ kind: PluginId.make(kind), name, row, isMain: false }]
          : [],
      ),
    );
  });

  return {
    accounts,
    links: Context.get(context, Links),
    repositories: Context.get(context, Repositories),
    thread: host.thread(),
    offer,
    /** What the keychain hears of credentials that no instance uses. */
    credentialUsers: Effect.flatMap(uses.all, (all) =>
      Effect.map(
        Effect.forEach(all, ({ thing }) => thing.credentials ?? Effect.succeed([])),
        (found) => found.flat(),
      ),
    ),
    /** Added as a person does, with a token of this name, for this project alone. */
    account: Effect.fnUntraced(function* (id: ProjectId, token: string, address = FORGE_ADDRESS) {
      const credential = CredentialRef.make(`loft/${crypto.randomUUID()}`);
      credentials.set(credential, { token, isFor: [id] });
      const account = yield* accounts.add({ kind, address, credential });
      yield* offer(id);
      return account;
    }),
    /** Its credential is for these projects from now on. */
    moveTo: Effect.fnUntraced(function* ({ credential }: Account, ...isFor: ReadonlyArray<ProjectId>) {
      const before = credentials.get(credential);
      if (before !== undefined) {
        credentials.set(credential, { ...before, isFor });
        yield* Effect.forEach([...before.isFor, ...isFor], offer, { discard: true });
      }
    }),
    turn: Effect.fnUntraced(function* ({ id, credential }: Account, to: "off" | "on") {
      if (to === "off") {
        off.add(id);
      } else {
        off.delete(id);
      }
      yield* Effect.forEach(credentials.get(credential)?.isFor ?? [], offer, { discard: true });
    }),
    /** What the agent of a thread gets of a tool. */
    ask: (thread: Thread, name: string, input: object = {}) =>
      Effect.map(host.use(thread, name, input), ({ text }) => text),
  };
});
