import { askedAnew } from "@loft/database/Moment";
import { atomically } from "@loft/database/statements";
import { credentialNameOf, plainNameOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { NotFound, Rejected } from "@loft/domain/error";
import { credentialChain } from "@loft/domain/Permission";
import { heardIn } from "@loft/domain/Policy";
import { sentRefOf } from "@loft/domain/MessageCredential";
import type { MessageCredential, SentCredential } from "@loft/domain/MessageCredential";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { Projects } from "../projects/Projects.ts";
import { Credentials } from "./Credentials.ts";
import type { KeptCredential } from "./Credentials.ts";
import { GivenCredentials } from "./GivenCredentials.ts";
import { GivenStore } from "./GivenStore.ts";
import { GivenStoreLive } from "./GivenStoreLive.ts";
import { valueOf } from "./newValue.ts";
import { makeOfProject } from "./offered.ts";

export const makeGivenCredentials = Effect.fn("makeGivenCredentials")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const credentials = yield* Credentials;
  const projects = yield* Projects;
  const ofProject = yield* makeOfProject();
  const store = yield* GivenStore;
  const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(atomically(effect), SqlClient.SqlClient, sql);

  const find = Effect.fnUntraced(function* (ref: CredentialRef) {
    const found = (yield* credentials.list).find((one) => one.ref === ref);
    return found ?? (yield* new NotFound({ entity: "Credential", id: ref }));
  });

  const make = Effect.fnUntraced(function* (
    threadId: ThreadId,
    sent: Extract<SentCredential, { readonly _tag: "New" }>,
  ) {
    const { value: entered, zones, projectId } = sent;
    const ref = sentRefOf(sent);
    const value = yield* valueOf(ref, entered);
    const whose = projectId !== undefined ? { projectId } : zones === null ? { threadId } : {};
    yield* credentials.create({ ref, description: "", zones: zones ?? NO_ZONE, ...whose }, value);
    return yield* find(ref);
  });

  const mustFit = Effect.fnUntraced(function* (
    projectId: Thread["projectId"],
    credential: Pick<KeptCredential, "ref" | "zones" | "projectId">,
  ) {
    const { ref } = credential;
    if ((yield* ofProject(projectId))(credential)) {
      return undefined;
    }
    return yield* credential.projectId === undefined
      ? new Rejected({
          reason: "OutsideZone",
          detail: `${credentialNameOf(ref)} isn't available in this thread's zone. You can change its zones in the keychain.`,
        })
      : new Rejected({
          reason: "OutsideZone",
          detail: `${plainNameOf(ref)} belongs to another project, and this thread isn't in that. You can move it in the keychain.`,
        });
  });

  const mustBeAllowed = Effect.fnUntraced(function* (projectId: Thread["projectId"], ref: CredentialRef) {
    const said = heardIn(credentialChain(ref), yield* projects.saidIn(projectId));
    return said?.word === "never"
      ? yield* new Rejected({
          reason: "TurnedOff",
          detail: `The policy “${said.by.name}” doesn't let agents use ${credentialNameOf(ref)} here. You can change it in Settings, under Permissions.`,
        })
      : undefined;
  }, askedAnew);

  const give = Effect.fnUntraced(function* (
    { id, projectId }: Pick<Thread, "id" | "projectId">,
    sent: ReadonlyArray<SentCredential>,
  ) {
    const given: Array<MessageCredential> = [];
    for (const one of sent) {
      const credential = one._tag === "New" ? yield* make(id, one) : yield* find(one.ref);
      const { ref, kind, threadId } = credential;
      if (threadId === null) {
        yield* mustFit(projectId, credential);
      } else if (threadId !== id) {
        return yield* new NotFound({ entity: "Credential", id: ref });
      }
      yield* mustBeAllowed(projectId, ref);
      yield* store.add(id, ref);
      if (!given.some((other) => other.ref === ref)) {
        given.push({ ref, kind });
      }
    }
    return given;
  });

  return GivenCredentials.of({
    give: Effect.fn("GivenCredentials.give")((thread, sent) =>
      sent.length === 0 ? Effect.succeed([]) : transaction(give(thread, sent)),
    ),
    here: store.here,
    line: store.line,
    all: store.all,
    takeBack: Effect.fn("GivenCredentials.takeBack")(function* (threadId, ref) {
      const credential = yield* find(ref);
      yield* store.remove(threadId, ref);
      if (credential.threadId === threadId) {
        yield* credentials.remove(ref);
      }
    }, transaction),
    keep: Effect.fn("GivenCredentials.keep")(function* (ref, { description, zones }) {
      yield* credentials.write({ ref, description, zones }, undefined);
      yield* credentials.keepFor(ref, {});
    }, transaction),
  });
});

export const GivenCredentialsLive = Layer.effect(GivenCredentials, makeGivenCredentials()).pipe(
  Layer.provide(GivenStoreLive),
);
