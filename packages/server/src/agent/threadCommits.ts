import type { CallId } from "@loft/domain/CallId";
import { NOT_SIGNED } from "@loft/domain/CommitSettings";
import { COMMIT } from "@loft/domain/KeyUse";
import type { CommitSettings } from "@loft/domain/CommitSettings";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { Access } from "../access/Access.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { makeOfProject } from "../credentials/offered.ts";
import { Projects } from "../projects/Projects.ts";
import type { Place } from "./Places.ts";

/** Finds whose the commits of a thread's commands are, and what signs them; nothing if nobody has said that. */
export const makeThreadCommits = Effect.fnUntraced(function* ({
  id: threadId,
  projectId,
}: Pick<Thread.Thread, "id" | "projectId">) {
  const access = yield* Access;
  const places = yield* CredentialPlaces;
  const ofProject = yield* makeOfProject();
  const projects = yield* Projects;

  return Effect.fn("ThreadCredentials.commitsFor")(function* (callId: CallId, { gives }: Pick<Place, "gives">) {
    const { settings } = yield* Effect.orDie(projects.equipped(projectId));
    const said = (name: keyof CommitSettings) => settings.commits.get(name)?.value;
    const [name, email, key] = [said("name"), said("email"), said("key")];
    const config = {
      ...(name === undefined ? {} : { "user.name": name }),
      ...(email === undefined ? {} : { "user.email": email }),
    };
    const isHad = yield* Effect.orDie(ofProject(projectId));
    const credential =
      key === undefined || key === NOT_SIGNED || !gives.includes("agent")
        ? undefined
        : (yield* places.all).find(
            (one) => one.ref === key && (one.kind === "ssh" || one.kind === "gpg") && isHad(one),
          );
    const decided =
      credential === undefined
        ? "never"
        : (yield* access.evaluate({ threadId, callId }, { _tag: "Key", ref: credential.ref, use: COMMIT })).word;
    const value =
      credential === undefined || decided === "never"
        ? undefined
        : yield* places.current(credential.ref).pipe(
            Effect.tapError(({ message }) =>
              Effect.logWarning("Commits are not signed", { credential: credential.ref, detail: message }),
            ),
            Effect.orElseSucceed(() => undefined),
          );
    const signer =
      credential === undefined || (value?._tag !== "Ssh" && value?._tag !== "Gpg")
        ? null
        : {
            ref: credential.ref,
            key: value.privateKey,
            publicKey: value.publicKey,
            isAsked: decided !== "allow",
            ...(value._tag === "Gpg" ? { fingerprint: value.fingerprint } : {}),
          };
    return signer === null && Object.keys(config).length === 0 ? undefined : { config, signer, folder: null };
  });
});
