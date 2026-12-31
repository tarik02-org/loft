import type { CallId } from "@loft/domain/CallId";
import { CredentialRef, isKey } from "@loft/domain/Credential";
import type { Credential } from "@loft/domain/Credential";
import { isSecretHandle, secretHandleId } from "@loft/domain/SecretHandle";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Access } from "../access/Access.ts";
import { makeWhenOpen } from "../access/whenOpen.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { givenOf } from "../credentials/given.ts";
import { makeOffered, meantBy } from "../credentials/offered.ts";
import { isTellable } from "../credentials/value.ts";
import type { TellableValue } from "../credentials/value.ts";
import { makeAskForCredential } from "./askForCredential.ts";
import { makeConnectingTools } from "./connectingTools.ts";
import { makeCredentialLists } from "./credentialLists.ts";
import { makeCredentialTool } from "./makeCredentialTool.ts";
import { Projects } from "../projects/Projects.ts";
import type { Place } from "./Places.ts";
import { makeThreadCommits } from "./threadCommits.ts";

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const INVALID_HANDLE = "This secret handle is unknown or no longer valid. Capture the secret again in the same script.";
const shown = (value: TellableValue): string => {
  switch (value._tag) {
    case "Secret":
      return Redacted.value(value.value);
    case "OAuth":
      return Redacted.value(value.accessToken);
    case "Login":
      return `username: ${value.username}\npassword: ${Redacted.value(value.password)}`;
  }
};

/** Credentials as one thread gets them: those of its zone, each use asked for and remembered. */
export const makeThreadCredentials = Effect.fn("makeThreadCredentials")(function* (
  thread: Pick<Thread.Thread, "id" | "projectId">,
) {
  const { id: threadId, projectId } = thread;
  const access = yield* Access;
  const credentials = yield* Credentials;
  const offeredTo = yield* makeOffered();
  const places = yield* CredentialPlaces;
  const whenOpen = yield* makeWhenOpen();
  const projects = yield* Projects;
  const uses = yield* CredentialUses;

  const offered = offeredTo(threadId, projectId);
  const zone = Effect.map(Effect.orDie(projects.get(projectId)), ({ zoneId }) => zoneId);

  const find = Effect.fnUntraced(function* (name: string) {
    const found = meantBy(yield* offered, name);
    return (
      found ??
      (yield* Tool.failed(`There is no credential "${name}" here. \`list_credentials\` names those there are.`))
    );
  });

  const take = Effect.fnUntraced(function* (
    { ref }: Credential,
    callId: Tool.ToolCall["callId"],
    detail: string,
    use: { readonly by: "command"; readonly at: string } | { readonly by: "reveal" },
  ) {
    const kind = use.by === "command" ? "credential.use" : "credential.reveal";
    yield* access.check({ threadId, callId }, { kind, target: ref, detail });
    const value = yield* whenOpen({ threadId, callId }, ref, places.current(ref));
    yield* uses.record(ref, { ...use, threadId });
    return value;
  });

  return {
    commitsFor: yield* makeThreadCommits(thread),
    /**
     * Those that something may have which uses them for as long as it is there, and reads them itself each time. Whoever
     * gives them asks for leave. Keys stay on the server, so none is lent.
     */
    lend: Effect.fn("ThreadCredentials.lend")(function* (
      names: ReadonlyArray<string>,
      {
        place,
        isForGood,
      }: {
        readonly place: Pick<Place, "name" | "gives"> | undefined;
        /** Whether it is there for longer than this conversation, for which some credentials are alone. */
        readonly isForGood: boolean;
      },
    ) {
      const wanted = yield* Effect.forEach(names, find);
      const kept = new Map((yield* credentials.list).map((one) => [one.ref, one]));
      for (const { ref, kind } of wanted) {
        if (isKey(kind)) {
          return yield* Tool.failed(
            `${ref} is a key that stays on the server. An MCP server takes a token or a login.`,
          );
        }
        const { threadId: only } = kept.get(ref) ?? {};
        if (only === undefined) {
          return yield* Tool.failed(`${ref} is not in Loft's own keychain, where an MCP server has to have it.`);
        }
        if (only !== null && isForGood) {
          return yield* Tool.failed(
            `${ref} is for this conversation alone. Ask the person to keep it for the project.`,
          );
        }
        if (place !== undefined && !place.gives.includes("environment")) {
          return yield* Tool.failed(`${place.name} cannot be given ${ref}. Use another environment.`);
        }
      }
      return wanted.map(({ ref }) => ref);
    }),
    /** What a command gets, by the names of its variables. */
    give: Effect.fn("ThreadCredentials.give")(function* (
      callId: CallId,
      wanted: Readonly<Record<string, string>>,
      { detail, place }: { readonly detail: string; readonly place: Pick<Place, "name" | "gives"> },
    ) {
      const secrets = yield* Tool.CallSecrets;
      const found = yield* Effect.forEach(
        Object.entries(wanted),
        Effect.fnUntraced(function* ([variable, name]) {
          if (!VARIABLE.test(variable)) {
            return yield* Tool.failed(`"${variable}" cannot be the name of a variable`);
          }
          if (isSecretHandle(name)) {
            if (!place.gives.includes("environment")) {
              return yield* Tool.failed(`${place.name} cannot be given ${name}. Use another environment.`);
            }
            const what = yield* secrets.describe(name);
            if (what === undefined) {
              return yield* Tool.failed(INVALID_HANDLE);
            }
            return {
              _tag: "Handle" as const,
              variable,
              handle: name,
              what,
              ref: CredentialRef.make(`script/${secretHandleId(name)}`),
            };
          }
          const credential = yield* find(name);
          if (isKey(credential.kind) && !place.gives.includes("agent")) {
            return yield* Tool.failed(
              credential.kind === "ssh"
                ? `${name} is an SSH key. Those stay on the server, and Loft cannot have commands in \`${place.name}\` sign with one, whatever is installed there. Use a sandbox, an environment that Loft reaches over SSH, or a token with https.`
                : `${name} is a key that stays on the server, and nothing in \`${place.name}\` can work with it from there. Use another environment.`,
            );
          }
          if (!isKey(credential.kind) && !place.gives.includes("environment")) {
            return yield* Tool.failed(`${place.name} cannot be given ${name}. Use another environment.`);
          }
          return { _tag: "Credential" as const, variable, credential };
        }),
      );
      const handleActions = [
        ...new Map(
          found
            .filter((one) => one._tag === "Handle")
            .map(({ ref, what }) => [
              ref,
              { kind: "credential.use" as const, target: ref, called: `${what} from this script`, detail },
            ]),
        ).values(),
      ];
      if (handleActions.length > 0) {
        yield* access.checkAll({ threadId, callId }, handleActions);
      }
      const values = yield* Effect.forEach(
        found,
        Effect.fnUntraced(function* (entry) {
          if (entry._tag === "Handle") {
            const resolved = yield* secrets.resolve(entry.handle);
            if (resolved === undefined) {
              return yield* Tool.failed(INVALID_HANDLE);
            }
            return {
              name: entry.variable,
              ref: entry.ref,
              value: { _tag: "Secret" as const, value: resolved.value },
            };
          }
          const { variable, credential } = entry;
          const { ref, kind } = credential;
          const use = { by: "command", at: place.name } as const;
          if (!isKey(kind)) {
            const value = yield* take(credential, callId, detail, use);
            const now =
              credential.hasCode === true ? yield* Effect.mapError(places.codeNow(ref), Tool.toFailure) : undefined;
            return { name: variable, ref, value, code: now?.code };
          }
          // What it is for is known only as the command runs, and is asked then.
          yield* access.checkKey(threadId, ref);
          return { name: variable, ref, value: yield* whenOpen({ threadId, callId }, ref, places.current(ref)) };
        }),
      );
      return givenOf(values);
    }),
    tools: [
      ...(yield* makeCredentialLists(threadId, offered, zone)),
      yield* makeAskForCredential(threadId),
      yield* makeCredentialTool(thread),
      ...(yield* makeConnectingTools(thread, offered)),
      Tool.own({
        name: "reveal_credential",
        rareFor: "sign-ins and secrets",
        description:
          "Read the value of a credential into this conversation, where it stays. Only where the value itself is needed: a command gets one that nobody sees with the `credentials` of `bash`. Not for keys of SSH, age and GPG.",
        input: Schema.Struct({
          name: Schema.String,
          reason: Schema.String.annotate({ description: "For the person" }),
        }),
        resumable: true,
        run: Effect.fnUntraced(function* ({ name, reason }, { callId }) {
          const credential = yield* find(name);
          const never = Tool.failed(
            "Keys never leave the server. Commands can work with one through the `credentials` of `bash`.",
          );
          if (isKey(credential.kind)) {
            return yield* never;
          }
          const value = yield* take(credential, callId, reason, { by: "reveal" });
          return isTellable(value) ? shown(value) : yield* never;
        }),
      }),
    ],
  };
});
