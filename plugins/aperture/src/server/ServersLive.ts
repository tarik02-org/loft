import { covers } from "@aperture-browser/control-api";
import { Accounts, ControlClient, Workspaces } from "@aperture-browser/control-api/client";
import { ask as asked, makeAtomically } from "@loft/database/Store";
import { addressOf } from "@loft/domain/Connection";
import { WELL, signInAgain } from "@loft/domain/ConnectionStatus";
import type { CredentialRef } from "@loft/domain/Credential";
import type { ThreadId } from "@loft/domain/Thread";
import { isOffText } from "@loft/domain/TurnedOff";
import type { ProjectId } from "@loft/domain/Project";
import { Self } from "@loft/plugin/Self";
import { Equipment, instanceName } from "@loft/plugin/server/Equipment";
import { Keychain } from "@loft/plugin/server/Keychain";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { makeLiveness } from "@loft/plugin/server/Liveness";
import { STATUSES } from "@loft/plugin/statuses";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";

import { ApertureProblem, ServerId } from "../Browser.ts";
import type { Server, AddServer } from "../Browser.ts";
import { PLUGIN } from "../mention.ts";
import { Servers } from "./Servers.ts";
import { ServerStore } from "./ServerStore.ts";
import type { OpenServer } from "./Servers.ts";
import { answered } from "./problem.ts";
import type { Failed } from "./problem.ts";
import { refusedAt } from "./sleeping.ts";

export const makeServers = Effect.fn("makeServers")(function* () {
  const store = yield* ServerStore;
  const atomically = yield* makeAtomically();
  const http = yield* HttpClient.HttpClient;
  const credentials = yield* Keychain;
  const equipment = yield* Equipment;
  const turnedOff = yield* TurnedOff;
  const { tell } = yield* Self;
  const liveness = makeLiveness<ServerId>(tell(STATUSES));
  /** Those that did not take the token when they were asked last, with what is said of that. */
  const refusing = new Map<ServerId, string>();

  const stored = asked(store.all);
  const list = Effect.map(stored, (all) => all.map(({ placeId: _placeId, ...server }): Server => server));

  const signIn = (credential: CredentialRef, threadId?: ThreadId) =>
    credentials.read(credential, threadId).pipe(
      Effect.map(({ token }) => token),
      Effect.catchTag("CredentialMissing", ({ message }) =>
        Effect.fail(new ApertureProblem({ reason: { _tag: "SignIn" }, detail: message })),
      ),
    );
  const callAt = <A, E extends Failed>(
    { address, token }: Pick<OpenServer, "address" | "token">,
    call: Effect.Effect<A, E, ControlClient>,
  ) =>
    call.pipe(
      Effect.provide(
        ControlClient.layer({ baseUrl: address, token: Redacted.value(token), userAgent: "loft" }).pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
        ),
      ),
      answered(address),
    );

  const open = Effect.fn("Servers.open")(function* (id: ServerId, threadId?: ThreadId) {
    const server = (yield* stored).find((one) => one.id === id);
    if (server === undefined) {
      return yield* new ApertureProblem({
        reason: { _tag: "Missing" },
        detail: "This Aperture was removed from the settings",
      });
    }
    if (yield* turnedOff.has(id)) {
      return yield* new ApertureProblem({
        reason: { _tag: "Refused" },
        detail: isOffText(`${server.account} on ${new URL(server.address).host}`),
      });
    }
    return { ...server, token: yield* signIn(server.credential, threadId) };
  });

  const ask = Effect.fn("Servers.ask")(function* <A, E extends Failed>(
    id: ServerId,
    call: (server: OpenServer) => Effect.Effect<A, E, ControlClient>,
    threadId?: ThreadId,
  ) {
    const server = yield* open(id, threadId);
    return yield* callAt(server, call(server)).pipe(
      Effect.tap(() => {
        refusing.delete(id);
        return liveness.heard(id);
      }),
      Effect.tapError(({ reason, detail }) => {
        if (reason._tag === "Unavailable") {
          return liveness.down(id, detail);
        }
        if (reason._tag === "SignIn") {
          refusing.set(id, detail);
        }
        return liveness.heard(id);
      }),
    );
  });

  const usableIn = Effect.fn("Servers.usableIn")(function* (projectId: ProjectId) {
    const all = yield* list;
    return (yield* equipment.within(projectId)).flatMap(({ row }) => all.filter(({ id }) => id === row));
  });

  const hereIn = Effect.fn("Servers.hereIn")(function* (projectId: ProjectId, threadId?: ThreadId) {
    const all = yield* list;
    return (yield* equipment.here(projectId, threadId)).flatMap(({ row }) => all.filter(({ id }) => id === row));
  });

  const rename = Effect.fn("Servers.rename")(function* (id: ServerId, name: string) {
    yield* asked(store.rename(id, name));
  });

  const add = Effect.fn("Servers.add")(function* ({ credential, place, ...given }: AddServer) {
    const address = addressOf(given.address) ?? given.address;
    const at = { address, token: yield* signIn(credential) };
    const { name, scopes } = yield* callAt(at, Accounts.current({}));
    if (!covers(scopes, "sessions:write")) {
      return yield* new ApertureProblem({
        reason: { _tag: "Forbidden" },
        detail: "The token may not make sessions. Make one with the scope sessions:write.",
      });
    }
    const places = place === null ? [] : yield* callAt(at, Workspaces.list.all({}));
    const placeId = places.find((one) => one.name === place || one.id === place)?.id ?? null;
    if (place !== null && placeId === null) {
      return yield* new ApertureProblem({
        reason: { _tag: "Missing" },
        detail: `${name} is in no workspace "${place}" at ${address}. Admit the account there first.`,
      });
    }
    const taken = (yield* list).map((server) => server.name);
    const row = yield* asked(
      store.add({ name: instanceName(name, taken), address, credential, account: name, place, placeId }),
    );
    return { ...row, address, credential, account: name, place };
  });

  const remove = Effect.fn("Servers.remove")(function* (id: ServerId) {
    // Together, or another one could have the name in between, and what is said of it would be forgotten.
    yield* store.remove(id).pipe(
      Effect.flatMap((name) => (name === undefined ? Effect.void : equipment.forget({ kind: PLUGIN, name }))),
      atomically,
      asked,
    );
    yield* turnedOff.forget(id);
  });

  const statuses = Effect.map(list, (all) =>
    all.map(({ id }) => {
      const problem = refusing.get(id);
      return {
        key: id,
        status: {
          state: problem === undefined ? WELL : signInAgain(problem),
          facts: liveness.factsOf(id, { up: ["Server", "Answers"], heard: "Last answer" }),
        },
      };
    }),
  );

  const refusedSleep = Effect.fn("Servers.refusedSleep")(function* (seconds: number | null) {
    const said = yield* Effect.forEach(
      yield* list,
      ({ id }) =>
        open(id).pipe(
          Effect.flatMap((server) => refusedAt(server, seconds)),
          Effect.provideService(HttpClient.HttpClient, http),
          // That it does not answer is said of the Aperture itself.
          Effect.orElseSucceed(() => undefined),
        ),
      { concurrency: 4 },
    );
    return said.filter((why) => why !== undefined);
  });

  const look = Effect.fn("Servers.look")((id: ServerId) =>
    liveness.isKnown(id) ? Effect.void : Effect.ignore(ask(id, () => Accounts.current({}))),
  );

  return Servers.of({ list, usableIn, hereIn, rename, add, remove, open, ask, statuses, refusedSleep, look });
});

export const ServersLive = Layer.effect(Servers, makeServers());

export const serverInstances = Equipment.addMade(
  Effect.map(Servers, ({ list, rename }) => ({
    list: Effect.map(list, (all) =>
      all.map(({ id, name, credential, account, address }) => ({
        kind: PLUGIN,
        kindName: "Aperture",
        name,
        about: `browsers that the person watches, on ${new URL(address).host} as ${account}`,
        shownAs: `${new URL(address).host} · ${account}`,
        credential,
        problem: null,
        row: id,
      })),
    ),
    rename: (row, name) => rename(ServerId.make(row), name),
  })),
);
