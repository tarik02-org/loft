import { CredentialRef, OWN_STORE, plainRef, refInProject } from "@loft/domain/Credential";
import type * as Thread from "@loft/domain/Thread";
import { NO_ZONE, onlyIn, zonesSaid } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import { PlaceClosed } from "@loft/plugin/server/PasswordPlaces";
import * as Listed from "@loft/utils/Listed";
import * as Effect from "effect/Effect";

import type { AccessCall } from "../access/Access.ts";
import { makeWhenOpen } from "../access/whenOpen.ts";
import type { NotHad } from "../access/whenOpen.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { Credentials } from "../credentials/Credentials.ts";
import type { LoginKept } from "../credentials/Credentials.ts";
import { toKeep } from "../credentials/toKeep.ts";
import { KINDS } from "../credentials/value.ts";
import type { CredentialValue } from "../credentials/value.ts";
import { Projects } from "../projects/Projects.ts";
import { Threads } from "../threads/Threads.ts";
import { conversationOf, makeProjectMeant, nameFrom, whoseSaid } from "./addedCredential.ts";
import type { KeptFor } from "./addedCredential.ts";
import { usesOf } from "./credentialWords.ts";

interface Wanted {
  readonly name: string;
  readonly keptIn: string | undefined;
  readonly whose: KeptFor;
  /** Where it goes if the agent names no place. */
  readonly usual: "loft" | "vault";
}

interface Said extends Pick<LoginKept, "sites"> {
  readonly description: string;
  readonly newId: string;
  /** Fails if it may not be written any more. Asked right before, as the person may have taken days to unlock a vault. */
  readonly stillMay?: Effect.Effect<void, PlaceClosed>;
}

const takenSaid = (ref: CredentialRef) => `There is a credential called ${plainRef(ref)} already.`;

export const keptSaid = (ref: CredentialRef, value: CredentialValue): string =>
  `It is kept as \`${ref}\`. Name it in the \`credentials\` of \`bash\`.\n\n${usesOf([KINDS[value._tag]])}`;

/** Keeps what an agent adds where it says: in Loft, or in a vault that Loft may write to. */
export const makeKeeping = Effect.fnUntraced(function* ({
  id: threadId,
  projectId,
}: Pick<Thread.Thread, "id" | "projectId">) {
  const catalog = yield* Catalog;
  const credentials = yield* Credentials;
  const places = yield* CredentialPlaces;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const whenOpen = yield* makeWhenOpen();
  const meant = yield* makeProjectMeant(projectId);

  const conversation = Effect.map(Effect.orDie(threads.workFrom(threadId)), (work) => conversationOf(work, threadId));

  const isTaken = (ref: CredentialRef) => Effect.map(places.all, (all) => all.some((one) => one.ref === ref));

  /** Where that is, with what the person is told of it. */
  const homeFor = Effect.fnUntraced(function* ({ name: wanted, keptIn, whose, usual }: Wanted) {
    const { zoneId } = yield* Effect.orDie(projects.get(projectId));
    const project = yield* meant();
    const writable = yield* places.writable(zoneId);
    const stores = [...writable.map(({ name }): string => name), OWN_STORE];
    const store = keptIn ?? (usual === "vault" && whose === undefined ? (stores[0] ?? OWN_STORE) : OWN_STORE);
    if (whose !== undefined && store !== OWN_STORE) {
      return yield* Tool.failed(`Only Loft itself can keep one for this ${whose} alone. Leave out \`kept_in\`.`);
    }
    if (!stores.includes(store)) {
      return yield* Tool.failed(`Loft can add nothing to "${store}". It can to ${Listed.or(stores)}.`);
    }

    const name = yield* nameFrom(wanted);
    const ref = whose === "project" ? refInProject(name, project.id) : CredentialRef.make(`${store}/${name}`);
    const place = writable.find((one) => one.name === store);
    const zones = place === undefined ? onlyIn(zoneId) : yield* place.zones;
    const owner =
      whose === "conversation"
        ? { zones: NO_ZONE, threadId: yield* conversation }
        : whose === "project"
          ? { zones: NO_ZONE, projectId: project.id }
          : { zones };

    return {
      ref,
      name,
      place,
      owner,
      title: place?.title ?? "Loft",
      does: `add ${plainRef(ref)} to ${place?.title ?? "the keychain"}`,
      facts: {
        "Kept in": place?.title ?? "Loft",
        ...(whoseSaid(whose, project) ?? { Zone: zonesSaid(zones, yield* catalog.zones) }),
      },
    };
  });
  type Home = Effect.Success<ReturnType<typeof homeFor>>;

  const checkFree = Effect.fnUntraced(function* (ref: CredentialRef) {
    if (yield* isTaken(ref)) {
      return yield* Tool.failed(takenSaid(ref));
    }
  });

  /** Writes to a place once. While it is locked the person is asked to open it, and nothing was written yet. */
  const write = (call: AccessCall, ref: CredentialRef, writing: Effect.Effect<void, NotHad>) =>
    whenOpen(
      call,
      ref,
      Effect.gen(function* () {
        const waitsAgain = yield* yield* Tool.CallNeedsEnd;
        yield* Effect.tapError(writing, (error) =>
          error._tag === "PlaceClosed" && error.isLocked === true ? Effect.sync(waitsAgain) : Effect.void,
        );
      }),
    );

  const keep = Effect.fnUntraced(function* (
    call: AccessCall,
    { ref, name, place, owner }: Home,
    { description, sites, newId, stillMay = Effect.void }: Said,
    value: CredentialValue,
  ) {
    if (place === undefined) {
      const login = sites === undefined ? undefined : { sites };
      return yield* Effect.catchTag(
        Effect.gen(function* () {
          yield* stillMay;
          return yield* credentials.create({ ref, description, madeAs: newId, login, ...owner }, value);
        }),
        ["NotFound", "Rejected", "PlaceClosed"],
        Tool.toFailure,
      );
    }

    const kept = yield* toKeep({ ref, title: description || name, sites }, value);
    if (kept === undefined) {
      return yield* Tool.failed(`${place.title} keeps no credential of this kind.`);
    }
    return yield* write(
      call,
      ref,
      Effect.gen(function* () {
        yield* stillMay;
        if (!(yield* place.writing.isAllowed)) {
          return yield* new PlaceClosed({ detail: `Loft may no longer add anything to ${place.title}` });
        }
        if (yield* isTaken(ref)) {
          return yield* new PlaceClosed({ detail: takenSaid(ref) });
        }
        return yield* place.writing.add(kept);
      }),
    );
  });

  return { conversation, homeFor, checkFree, write, keep };
});
export type Keeping = Effect.Success<ReturnType<typeof makeKeeping>>;
