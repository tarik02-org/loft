import { askedAnew } from "@loft/database/Moment";
import { credentialRefOf, isKey, OWN_STORE, plainNameOf, plainRef, storeOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import type { Site } from "@loft/domain/Site";
import type * as Thread from "@loft/domain/Thread";
import { isInNone, NO_ZONE, zonesSaid } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";

import { Access } from "../access/Access.ts";
import type { Intended } from "../access/Access.ts";
import { makeWhenOpen } from "../access/whenOpen.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import type { AnyCredential } from "../credentials/CredentialPlaces.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import type { OfferedCredential } from "../credentials/offered.ts";
import type { CredentialValue } from "../credentials/value.ts";
import { Projects } from "../projects/Projects.ts";
import { factsOf, KIND, ONLY_THREAD, onlyProject } from "./addedCredential.ts";
import type { KeptFor } from "./addedCredential.ts";
import { usesOf } from "./credentialWords.ts";
import { keptSaid, makeKeeping } from "./keepingIn.ts";
import { sitesFrom, sitesSaid } from "./sitesGiven.ts";

interface Putting {
  readonly from?: string;
  readonly replaces?: string;
  readonly name?: string;
  readonly description?: string;
  readonly username?: string;
  readonly sites?: ReadonlyArray<string>;
  readonly kept_in?: string;
  readonly kept_for?: KeptFor;
}

// Before all else on the card, whose end is folded.
const UNTIL_NOW = "Available until now";
const THEN = "Available from now on";

/** The secret of a value that may be copied. */
const secretIn = (value: CredentialValue): Redacted.Redacted | undefined =>
  value._tag === "Secret" ? value.value : value._tag === "Login" ? value.password : undefined;

/**
 * Puts a secret into a vault, or has it be the password of a login that is there. It is one that the agent hands over, or
 * that of another credential, which the agent names and never sees.
 */
export const makePutting = Effect.fnUntraced(function* (
  thread: Pick<Thread.Thread, "id" | "projectId">,
  find: (name: string) => Effect.Effect<OfferedCredential, Tool.ToolFailure>,
) {
  const access = yield* Access;
  const catalog = yield* Catalog;
  const credentials = yield* Credentials;
  const places = yield* CredentialPlaces;
  const projects = yield* Projects;
  const uses = yield* CredentialUses;
  const whenOpen = yield* makeWhenOpen();
  const { homeFor, checkFree, write, keep } = yield* makeKeeping(thread);

  /** Who may ask for one that is there. */
  const audienceOf = Effect.fnUntraced(function* ({
    threadId = null,
    projectId,
    zones,
  }: Partial<Pick<AnyCredential, "threadId" | "projectId">> & Pick<AnyCredential, "zones">) {
    if (threadId !== null) {
      return ONLY_THREAD;
    }
    if (projectId !== undefined) {
      return onlyProject(yield* Effect.orDie(projects.get(projectId)));
    }
    const said = zonesSaid(zones, yield* catalog.zones);
    return zones._tag === "Only" && !isInNone(zones) ? `Zone ${said}` : said;
  });
  const titleOf = (ref: CredentialRef) => places.place(storeOf(ref))?.title ?? "Loft";

  const sitesShown = (sites: ReadonlyArray<Site> | undefined) =>
    Effect.map(catalog.environments, (environments) => sitesSaid(sites ?? [], environments));

  /** A vault says it without being opened, and Loft's own are always open. */
  const usernameOf = Effect.fnUntraced(function* ({ ref, kind, username }: AnyCredential) {
    if (kind !== "login" || username !== undefined) {
      return username;
    }
    const value = yield* Effect.catchTag(credentials.read(ref), ["NotFound", "StoreUnavailable"], Tool.toFailure);
    return value._tag === "Login" ? value.username : undefined;
  });

  const sourceOf = Effect.fnUntraced(function* (name: string) {
    const source = yield* find(name);
    if (isKey(source.kind)) {
      return yield* Tool.failed(`${source.ref} is a key. Those stay where they are.`);
    }
    if (source.kind === "oauth") {
      return yield* Tool.failed(`${source.ref} is renewed by Loft again and again, so a copy would soon be over.`);
    }
    return { source, username: yield* usernameOf(source) };
  });
  type Source = Effect.Success<ReturnType<typeof sourceOf>>;

  /** A new credential for it. */
  const newOne = Effect.fnUntraced(function* (given: Putting, copied: Source | undefined) {
    const source = copied?.source;
    const name = given.name ?? (source === undefined ? undefined : plainNameOf(source.ref).split("/").at(-1));
    if (name === undefined) {
      return yield* Tool.failed("Give it a `name`.");
    }
    const home = yield* homeFor({ name, keptIn: given.kept_in, whose: given.kept_for, usual: "loft" });
    const { ref, title } = home;
    if (source !== undefined && storeOf(source.ref) === storeOf(ref)) {
      return yield* Tool.failed(`${source.ref} is in ${title} already. Say with \`kept_in\` where to copy it to.`);
    }
    yield* checkFree(ref);

    const { description = source?.description ?? "" } = given;
    const username = given.username ?? copied?.username;
    const sites = yield* sitesFrom(given, username, source?.sites);
    const left = [
      ...(source?.hasCode === true ? ["its one-time codes"] : []),
      ...(source?.passkeyAt === undefined ? [] : ["its passkey"]),
    ];

    return {
      ref,
      does: source === undefined ? home.does : `copy ${plainRef(source.ref)} to ${title}, as ${plainRef(ref)}`,
      replaced: undefined,
      facts: {
        ...(source === undefined
          ? home.facts
          : { [UNTIL_NOW]: yield* audienceOf(source), [THEN]: yield* audienceOf(home.owner) }),
        "User name": username ?? null,
        Sites: yield* sitesShown(sites),
        "Sites until now":
          source?.kind === "login" && given.sites !== undefined ? (yield* sitesShown(source.sites)) || "None" : null,
        "Not copied": left.join(" and "),
        "What for": description,
      },
      put: Effect.fnUntraced(function* (callId: Tool.ToolCall["callId"], secret: Redacted.Redacted, newId: string) {
        const value: CredentialValue =
          username === undefined ? { _tag: "Secret", value: secret } : { _tag: "Login", username, password: secret };
        yield* keep({ threadId: thread.id, callId }, home, { description, sites, newId }, value);
        return keptSaid(ref, value);
      }),
    };
  });

  /** The password of a login that is there. */
  const passwordOf = Effect.fnUntraced(function* (
    { replaces, from: _from, ...more }: Putting & { readonly replaces: string },
    source: OfferedCredential | undefined,
    callId: Tool.ToolCall["callId"],
  ) {
    const other = Object.keys(more)[0];
    if (other !== undefined) {
      return yield* Tool.failed(`All else of a login stays when its password is replaced: leave out \`${other}\`.`);
    }
    const target = yield* find(replaces);
    const { ref, kind, sites } = target;
    if (kind !== "login") {
      return yield* Tool.failed(
        `${ref} is no login, and nobody would keep what it has now. Keep the other one under a name of its own.`,
      );
    }
    const { refusal } = yield* access.evaluate({ threadId: thread.id, callId }, { _tag: "KeyPolicy", ref });
    if (refusal !== undefined) {
      return yield* Tool.refused(refusal);
    }
    const title = titleOf(ref);
    const isOwn = storeOf(ref) === OWN_STORE;
    if (!isOwn && !(yield* places.writable()).some(({ name }) => name === storeOf(ref))) {
      return yield* Tool.failed(`Loft may only read ${ref}. The person can allow more in Connections → Passwords.`);
    }

    return {
      ref,
      does: `replace the password of ${plainRef(ref)}${source === undefined ? "" : ` with ${plainRef(source.ref)}`}`,
      replaced: target.identity,
      facts: {
        [UNTIL_NOW]: source === undefined ? null : yield* audienceOf(source),
        [THEN]: yield* audienceOf(target),
        "User name": (yield* usernameOf(target)) ?? null,
        Sites: yield* sitesShown(sites),
        "Password until now": isOwn ? "Loft keeps it for 30 days" : `${title} keeps it in the history of the entry`,
      },
      put: Effect.fnUntraced(function* (id: Tool.ToolCall["callId"], secret: Redacted.Redacted) {
        yield* write({ threadId: thread.id, callId: id }, ref, places.changePassword(ref, secret));
        return `\`${ref}\` has the new password, and all else of it is as it was. ${title} still keeps the one before.\n\n${usesOf([kind])}`;
      }),
    };
  });

  /** All that the person is asked about, as it is now. */
  const planOf = Effect.fnUntraced(function* (given: Putting, callId: Tool.ToolCall["callId"]) {
    const copied = given.from === undefined ? undefined : yield* sourceOf(given.from);
    const source = copied?.source;
    const { replaces } = given;
    const goal = yield* replaces === undefined
      ? newOne(given, copied)
      : passwordOf({ ...given, replaces }, source, callId);
    const target = plainRef(goal.ref);
    const putting: Intended = {
      kind: KIND,
      target,
      does: goal.does,
      detail: factsOf(goal.facts),
      approvalScope: JsonText.of([source?.identity ?? null, goal.replaced ?? null]),
      // A copy may be for more people and pages than the first one, and a password that is replaced is soon gone.
      ...(source !== undefined || goal.replaced !== undefined ? { isAlwaysAsked: true } : {}),
    };
    const reading: ReadonlyArray<Intended> =
      source === undefined
        ? []
        : [{ kind: "credential.use", target: source.ref, detail: `To copy it to ${target}`, isPartOf: true }];
    return { source, goal, actions: [putting, ...reading], shown: [putting.detail, putting.approvalScope].join("\n") };
  });

  /** With `handed`, which is the secret that the agent has. */
  return Effect.fnUntraced(function* (
    given: Putting,
    { callId, resumes }: Pick<Tool.ToolCall, "callId" | "resumes">,
    newId: string,
    handed: Effect.Effect<Redacted.Redacted, Tool.ToolFailure>,
  ) {
    const call = { threadId: thread.id, callId };
    const before = yield* credentials.madeAs(newId);
    if (given.from !== undefined && before !== undefined) {
      const value = yield* Effect.catchTag(credentials.read(before), ["NotFound", "StoreUnavailable"], Tool.toFailure);
      return keptSaid(before, value);
    }

    /** Until it is where it belongs, it is in Loft and in no zone: many services show a secret only once. */
    const hold = Effect.fnUntraced(function* (ref: CredentialRef) {
      const said = { ref: credentialRefOf(given.name ?? "new-password"), zones: NO_ZONE, madeAs: newId };
      return yield* Effect.catchTag(
        credentials.put(
          null,
          { ...said, description: `Until it is in ${plainRef(ref)}` },
          { _tag: "Secret", value: yield* handed },
        ),
        "NotFound",
        Tool.toFailure,
      );
    });
    const letGo = Effect.flatMap(credentials.madeAs(newId), (held) =>
      held === undefined ? Effect.void : credentials.remove(held),
    );

    return yield* Effect.gen(function* () {
      const planned = yield* planOf(given, callId);
      const held = given.from === undefined ? (before ?? (yield* hold(planned.goal.ref))) : undefined;
      yield* access.checkAll(call, planned.actions);
      const { source, goal, shown } = yield* askedAnew(planOf(given, callId));
      if (shown !== planned.shown) {
        return yield* Tool.failed("Something of it was changed while the person was asked. Call this again.");
      }

      const ref = held ?? source?.ref ?? goal.ref;
      const value = yield* whenOpen(call, ref, places.current(ref));
      const secret = secretIn(value);
      if (secret === undefined || Redacted.value(secret) === "") {
        return yield* Tool.failed(`${ref} has no password.`);
      }
      const said = yield* goal.put(callId, secret, newId);
      if (source !== undefined) {
        yield* uses.record(source.ref, { by: "copiedTo", at: plainRef(goal.ref), threadId: thread.id });
      }
      return said;
    }).pipe(
      Effect.onExit((exit) =>
        given.from !== undefined || (Exit.hasInterrupts(exit) && resumes()) ? Effect.void : letGo,
      ),
    );
  });
});
