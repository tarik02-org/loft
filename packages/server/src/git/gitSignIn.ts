import type { CredentialRef } from "@loft/domain/Credential";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as CommandLine from "effect/process/CommandLine";

import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { agentIn, ONLY_SIGNING_IN, serveAgent } from "../credentials/SshAgent.ts";
import type { CredentialValue } from "../credentials/value.ts";
import { KnownHostFiles } from "../credentials/KnownHostFiles.ts";
import { CredentialUnfit, RepositoryFailed } from "./error.ts";
import { failedFor } from "./gitFailures.ts";
import type { Remote } from "./GitRemotes.ts";

/** For the shell that `git` starts `ssh` with. */
const quoted = (text: string) => Result.getOrThrow(CommandLine.quote(text));

interface Login {
  readonly username: string;
  readonly password: Redacted.Redacted;
}

/** The name and the password for a server that asks for them. Hosts take any name beside a token. */
const loginOf = Match.valueTags({
  Secret: ({ value }): Login | undefined => ({ username: "oauth2", password: value }),
  OAuth: ({ accessToken }): Login | undefined => ({ username: "oauth2", password: accessToken }),
  Login: ({ username, password }): Login | undefined => ({ username, password }),
  Ssh: (): Login | undefined => undefined,
  Age: (): Login | undefined => undefined,
  Gpg: (): Login | undefined => undefined,
}) satisfies (value: CredentialValue) => Login | undefined;

/** What makes `git` sign in. */
interface SignIn {
  readonly config: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | Redacted.Redacted>>;
  /** What must not be seen in anything it says. */
  readonly hidden: ReadonlyArray<string>;
}

/** Has `git` sign in with the credential that was chosen for a repository, and with nothing else. */
export const makeGitSignIn = Effect.fn("makeGitSignIn")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const places = yield* CredentialPlaces;
  const uses = yield* CredentialUses;
  const hosts = yield* KnownHostFiles;

  const readCredential = Effect.fnUntraced(function* (ref: CredentialRef, { url, by }: Omit<Remote, "ref">) {
    const value = yield* places.current(ref).pipe(
      Effect.catchTag(
        ["NotFound", "StoreUnavailable", "NoToken", "PlaceClosed"],
        (error) =>
          new CredentialUnfit({
            ref,
            reason: error._tag === "PlaceClosed" && error.isLocked === true ? "Locked" : "Unavailable",
          }),
      ),
    );
    yield* uses.record(ref, { by, at: url });
    return value;
  });

  const signInOverSsh = Effect.fnUntraced(function* (remote: Omit<Remote, "ref">, folder: string) {
    const { url, credential: ref } = remote;
    const identity: Array<string> = [];
    if (ref === null) {
      identity.push("IdentityAgent=none", "IdentityFile=none");
    } else {
      const value = yield* readCredential(ref, remote);
      if (value._tag !== "Ssh") {
        return yield* new CredentialUnfit({ ref, reason: "NeedsSshKey" });
      }
      const { socket, publicKey, keep } = agentIn(folder);
      yield* serveAgent(socket, Effect.succeed([{ name: ref, key: value.privateKey }]), ONLY_SIGNING_IN).pipe(
        Effect.catchTag("AgentNotServed", () => failedFor(url)("NotRun")),
      );
      yield* keep(fs, value.publicKey);
      identity.push(`IdentityAgent="${socket}"`, `IdentityFile="${publicKey}"`);
    }
    const settings = [
      "BatchMode=yes",
      "ConnectTimeout=15",
      // A host is believed the first time. What it sends is shown before anyone takes it, and it cannot use a signature
      // that is given to it anywhere else.
      "StrictHostKeyChecking=accept-new",
      `UserKnownHostsFile="${yield* hosts.forGit(folder)}"`,
      "GlobalKnownHostsFile=none",
      "IdentitiesOnly=yes",
      ...identity,
    ].map((setting) => `-o ${quoted(setting)}`);
    const signIn: SignIn = {
      config: [],
      env: {
        GIT_ALLOW_PROTOCOL: "ssh",
        GIT_SSH_COMMAND: `ssh -F /dev/null -a -x ${settings.join(" ")}`,
        GIT_SSH_VARIANT: "ssh",
      },
      hidden: [],
    };
    return signIn;
  });

  const signInOverHttp = Effect.fnUntraced(function* (remote: Omit<Remote, "ref">) {
    const { url, credential: ref } = remote;
    const address = URL.parse(url);
    if (address === null) {
      return yield* new RepositoryFailed({ url, reason: "Unreadable", detail: "This isn't the address of a server" });
    }
    const { origin, protocol } = address;
    // A redirect may not lead from https to http.
    const env = { GIT_ALLOW_PROTOCOL: protocol === "https:" ? "https" : "http:https" };
    if (ref === null) {
      return { config: [], env, hidden: [] } satisfies SignIn;
    }
    const login = loginOf(yield* readCredential(ref, remote));
    if (login === undefined) {
      return yield* new CredentialUnfit({ ref, reason: "NeedsLogin" });
    }
    const signIn: SignIn = {
      // Asked for this address only: another host it redirects to gets nothing. The values are in the environment, as
      // anyone on the machine can list arguments.
      config: [
        `credential.${origin}.helper=!printf 'username=%s\\npassword=%s\\n' "$LOFT_GIT_USERNAME" "$LOFT_GIT_PASSWORD";:`,
      ],
      env: { ...env, LOFT_GIT_USERNAME: login.username, LOFT_GIT_PASSWORD: login.password },
      hidden: [Redacted.value(login.password)],
    };
    return signIn;
  });

  /** `folder` is for what it needs while the scope is open. */
  return (remote: Omit<Remote, "ref">, folder: string) =>
    /^https?:/.test(remote.url) ? signInOverHttp(remote) : signInOverSsh(remote, folder);
});
