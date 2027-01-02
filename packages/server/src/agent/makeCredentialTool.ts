import { plainRef } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import type { NewValue } from "@loft/domain/Keychain";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { valueOf } from "../credentials/newValue.ts";
import { fingerprintIn } from "../credentials/toKeep.ts";
import { KINDS } from "../credentials/value.ts";
import type { CredentialValue } from "../credentials/value.ts";
import { factsOf, keptFor, KIND, newIdFor } from "./addedCredential.ts";
import { usesOf } from "./credentialWords.ts";
import { makeKeeping } from "./keepingIn.ts";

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
export const makeCredentialTool = Effect.fnUntraced(function* (thread: Pick<Thread.Thread, "id" | "projectId">) {
  const access = yield* Access;
  const credentials = yield* Credentials;
  const digest = yield* Digest.Digest;
  const { homeFor, checkFree, keep } = yield* makeKeeping(thread);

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
      { kind, name, description = "", username, kept_in: keptIn, kept_for: whose },
      { callId },
    ) {
      const call = { threadId: thread.id, callId };
      const newId = yield* Effect.provideService(newIdFor(thread.id, callId), Digest.Digest, digest);
      const made = yield* credentials.madeAs(newId);
      if (made !== undefined) {
        return yield* Effect.flatMap(
          Effect.catchTag(credentials.current(made), ["NotFound", "StoreUnavailable", "NoToken"], Tool.toFailure),
          (value) => answerFor(made, value),
        );
      }

      const home = yield* homeFor({ name, keptIn, whose, usual: "vault" });
      const { ref, does, facts } = home;
      if ((kind === "login") !== (username !== undefined)) {
        return yield* Tool.failed("A login takes a `username`, and nothing else does.");
      }
      yield* checkFree(ref);
      yield* access.check(call, {
        kind: KIND,
        target: plainRef(ref),
        does,
        detail: factsOf({
          Makes: `${WHAT[kind]} that nobody sees`,
          "What for": description,
          "User name": username ?? null,
          ...facts,
        }),
      });

      const input: NewValue =
        username !== undefined ? { _tag: "NewLogin", username } : { _tag: kind === "ssh_key" ? "NewSsh" : "NewSecret" };
      const value = yield* Effect.catchTag(valueOf(ref, input), "Rejected", Tool.toFailure);
      yield* keep(call, home, { description, newId }, value);
      return yield* answerFor(ref, value);
    }),
  });
});
