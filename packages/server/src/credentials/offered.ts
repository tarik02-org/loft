import { plainRef } from "@loft/domain/Credential";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { isIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";

import { Projects } from "../projects/Projects.ts";
import { CredentialPlaces } from "./CredentialPlaces.ts";
import type { AnyCredential } from "./CredentialPlaces.ts";
import { GivenCredentials } from "./GivenCredentials.ts";

export interface OfferedCredential extends AnyCredential {
  /** By the person, for this conversation. */
  readonly isGiven: boolean;
}

/** Said to an agent in the place of names. */
export const NOT_TOLD =
  "A program outside has written here, so you are not told which there are until the person writes here again. Ask the person for the one you need with `ask_for_credential`.";

/**
 * Whether threads of a project have a credential: one of its zone, or one that belongs to the project or to one above it.
 * What is only for a conversation is none.
 */
export const makeOfProject = Effect.fn("makeOfProject")(function* () {
  const projects = yield* Projects;
  return Effect.fnUntraced(function* (id: ProjectId) {
    const { own, parents } = yield* projects.equipped(id);
    const line = new Set([own, ...parents].map((project) => project.id));
    return ({
      threadId,
      projectId,
      zones,
    }: Pick<AnyCredential, "projectId" | "zones"> & { readonly threadId?: ThreadId | null }): boolean =>
      (threadId ?? null) === null && (projectId === undefined ? isIn(zones, own.zoneId) : line.has(projectId));
  });
});

/** The one that an agent means. It may know it from before it was moved, or from a text that a person wrote then. */
export const meantBy = <A extends Pick<AnyCredential, "ref">>(all: ReadonlyArray<A>, name: string): A | undefined => {
  const alike = all.filter(({ ref }) => plainRef(ref) === plainRef(name));
  return all.find(({ ref }) => ref === name) ?? (alike.length === 1 ? alike[0] : undefined);
};

/** What a thread may ask for: what its project has, and what is only for this conversation. */
export const makeOffered = Effect.fn("makeOffered")(function* () {
  const given = yield* GivenCredentials;
  const places = yield* CredentialPlaces;
  const ofProject = yield* makeOfProject();
  return Effect.fnUntraced(function* (threadId: ThreadId, projectId: ProjectId) {
    const isHad = yield* Effect.orDie(ofProject(projectId));
    const [here, line] = yield* Effect.all([given.here(threadId), given.line(threadId)]);
    return (yield* places.all).flatMap((credential): ReadonlyArray<OfferedCredential> => {
      const isGiven = here.has(credential.ref);
      const isOffered = credential.threadId === null ? isHad(credential) : line.has(credential.threadId);
      return isOffered ? [{ ...credential, isGiven }] : [];
    });
  });
});
