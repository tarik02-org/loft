import { CredentialRef, OWN_STORE, plainRef, refInProject } from "@loft/domain/Credential";
import type { NewValue } from "@loft/domain/Keychain";
import type * as Thread from "@loft/domain/Thread";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Tool from "@loft/engine/Tool";
import * as Listed from "@loft/utils/Listed";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import { makeWhenOpen } from "../access/whenOpen.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { valueOf } from "../credentials/newValue.ts";
import { fingerprintIn, toKeep } from "../credentials/toKeep.ts";
import { KINDS } from "../credentials/value.ts";
import type { CredentialValue } from "../credentials/value.ts";
import { Projects } from "../projects/Projects.ts";
import { Threads } from "../threads/Threads.ts";
import {
  conversationOf,
  factsOf,
  keptFor,
  KIND,
  makeProjectMeant,
  nameFrom,
  newIdFor,
  whoseSaid,
} from "./addedCredential.ts";
import { usesOf } from "./credentialWords.ts";

const WHAT = { token: "a random token", login: "a login with a new password", ssh_key: "an SSH key" } as const;

const answerFor = Effect.fnUntraced(function* (ref: CredentialRef, value: CredentialValue) {
  return [
    `It is kept as \`${ref}\`. Name it in the \`credentials\` of \`bash\`.`,
    ...(value._tag === "Ssh"
      ? [`Public key: ${value.publicKey}`, `Fingerprint: ${yield* fingerprintIn(value.publicKey)}`]
      : []),
    "",
    usesOf([KINDS[value._tag]]),
  ].join("\n");
});

/** With which an agent makes a secret that nobody has to see. */
export const makeCredentialTool = Effect.fnUntraced(function* ({
  id: threadId,
  projectId,
}: Pick<Thread.Thread, "id" | "projectId">) {
  const access = yield* Access;
  const catalog = yield* Catalog;
  const credentials = yield* Credentials;
  const digest = yield* Digest.Digest;
  const places = yield* CredentialPlaces;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const whenOpen = yield* makeWhenOpen();
  const meant = yield* makeProjectMeant(projectId);

  return Tool.own({
    name: "make_credential",
    rareFor: "sign-ins and secrets",
    description:
      "Make a random token, a login with a new password, or an SSH key (Ed25519), and keep it in the person's keychain or their vault, such as Bitwarden. Nobody sees the secret, you neither: you get its name, and of a key the public half. Never make one in a command instead. For an account at a site in a browser, `make_login` of that does it.",
    input: Schema.Struct({
      kind: Schema.Literals(["token", "login", "ssh_key"]),
      name: Schema.NonEmptyString.annotate({ description: "Such as `nimbus-deploy`" }),
      description: Schema.optionalKey(Schema.String.annotate({ description: "What it is for" })),
      username: Schema.optionalKey(Schema.NonEmptyString.annotate({ description: "Of a login" })),
      kept_in: Schema.optionalKey(
        Schema.NonEmptyString.annotate({
          description:
            "`loft`, or a vault such as `bitwarden`. Without it, a vault that Loft may write to, if there is one",
        }),
      ),
      kept_for: keptFor,
    }),
    resumable: true,
    run: Effect.fnUntraced(function* (
      { kind, name: wanted, description = "", username, kept_in: keptIn, kept_for: whose },
      { callId },
    ) {
      const { zoneId } = yield* Effect.orDie(projects.get(projectId));
      const project = yield* meant();
      const writable = yield* places.writable(zoneId);
      const stores = [...writable.map(({ name }): string => name), OWN_STORE];
      const store = keptIn ?? (whose === undefined ? (stores[0] ?? OWN_STORE) : OWN_STORE);
      if (whose !== undefined && store !== OWN_STORE) {
        return yield* Tool.failed(`Only Loft itself can keep one for this ${whose} alone. Leave out \`kept_in\`.`);
      }
      if (!stores.includes(store)) {
        return yield* Tool.failed(`Loft can add nothing to "${store}". It can to ${Listed.or(stores)}.`);
      }
      if ((kind === "login") !== (username !== undefined)) {
        return yield* Tool.failed("A login takes a `username`, and nothing else does.");
      }
      const name = yield* nameFrom(wanted);
      const ref = whose === "project" ? refInProject(name, project.id) : CredentialRef.make(`${store}/${name}`);
      const newId = yield* Effect.provideService(newIdFor(threadId, callId), Digest.Digest, digest);
      if ((yield* credentials.madeAs(newId)) === ref) {
        return yield* Effect.flatMap(
          Effect.catchTag(credentials.current(ref), ["NotFound", "StoreUnavailable", "NoToken"], Tool.toFailure),
          (value) => answerFor(ref, value),
        );
      }
      if ((yield* places.all).some((one) => one.ref === ref)) {
        return yield* Tool.failed(`There is a credential called ${plainRef(ref)} already.`);
      }
      const place = writable.find((one) => one.name === store);
      const zone = (yield* catalog.zones).find(({ id }) => id === zoneId)?.name ?? null;
      yield* access.check(
        { threadId, callId },
        {
          kind: KIND,
          target: plainRef(ref),
          detail: factsOf({
            Makes: `${WHAT[kind]} that nobody sees`,
            "What for": description,
            "User name": username ?? null,
            "Kept in": place?.title ?? "Loft",
            ...(whoseSaid(whose, project) ?? { Zone: zone }),
          }),
        },
      );
      const input: NewValue =
        username !== undefined ? { _tag: "NewLogin", username } : { _tag: kind === "ssh_key" ? "NewSsh" : "NewSecret" };
      const value = yield* Effect.catchTag(valueOf(ref, input), "Rejected", Tool.toFailure);
      const kept = place === undefined ? undefined : yield* toKeep({ ref, title: description || name }, value);
      yield* place === undefined || kept === undefined
        ? Effect.catchTag(
            credentials.create(
              {
                ref,
                description,
                madeAs: newId,
                ...(whose === "conversation"
                  ? {
                      zones: NO_ZONE,
                      threadId: conversationOf(yield* Effect.orDie(threads.workFrom(threadId)), threadId),
                    }
                  : whose === "project"
                    ? { zones: NO_ZONE, projectId: project.id }
                    : { zones: onlyIn(zoneId) }),
              },
              value,
            ),
            ["NotFound", "Rejected"],
            Tool.toFailure,
          )
        : whenOpen(
            { threadId, callId },
            ref,
            Effect.gen(function* () {
              const waitsAgain = yield* yield* Tool.CallNeedsEnd;
              yield* place.writing
                .add(kept)
                .pipe(Effect.tapError(({ isLocked }) => (isLocked ? Effect.sync(waitsAgain) : Effect.void)));
            }),
          );
      return yield* answerFor(ref, value);
    }),
  });
});
