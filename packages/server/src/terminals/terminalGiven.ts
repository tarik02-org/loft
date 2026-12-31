import { asked, orDieAway } from "@loft/database/Store";
import type * as Environment from "@loft/domain/Environment";
import type { CredentialRef } from "@loft/domain/Credential";
import type { KeyUse } from "@loft/domain/KeyUse";
import type * as Terminal from "@loft/domain/Terminal";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";

import { Given, NOTHING_GIVEN } from "../credentials/given.ts";
import type { GivenCommits } from "../credentials/given.ts";
import { fingerprintOf } from "../credentials/fingerprint.ts";
import { KeyLeaves } from "../credentials/KeyLeaves.ts";
import type { Signing } from "../credentials/signing.ts";
import { flat, secretsIn } from "../credentials/sopsFile.ts";
import { serveGpgAgent } from "../credentials/GpgAgent.ts";
import type { MayUseGpg } from "../credentials/GpgAgent.ts";
import { RsaKeys } from "../credentials/RsaKeys.ts";
import { serveSopsKeys } from "../credentials/SopsKeys.ts";
import type { MayOpen } from "../credentials/SopsKeys.ts";
import { serveAgent } from "../credentials/SshAgent.ts";
import type { MaySign, OfferedKey } from "../credentials/SshAgent.ts";
import { KnownHosts } from "../environments/KnownHosts.ts";
import { KeyForwarding } from "../environments/KeyForwarding.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { configEnv, makeCommitSigning, signingConfig, socketIn } from "./commitSigning.ts";
import { makeGpgHomes } from "./gpgHome.ts";
import { makeSopsSearch } from "./sopsSearch.ts";
import { TerminalStore } from "./TerminalStore.ts";
import type { StoredTerminal } from "./TerminalStore.ts";

const encodeSandboxKeys = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ read: Schema.Array(Schema.String), gpg: Schema.optionalKey(Schema.String) })),
);
const GivenJson = Schema.fromJsonString(Given);
const encodeGiven = Schema.encodeEffect(GivenJson);
const decodeGiven = Schema.decodeEffect(GivenJson);
/** Where what a terminal was given is sealed for. */
export const terminalPlace = (id: Terminal.TerminalId) => `terminal:${id}`;

/** For a connection that was lost just as a command ended. */
const ONCE_MORE = { times: 5, schedule: Schedule.spaced(Duration.seconds(5)) };
const NO_COMMITS: GivenCommits = { config: {}, signer: null, folder: null };
const noSigning = (error: { readonly message: string }) =>
  Effect.as(Effect.logInfo("Commits of a command are not signed", { error }), undefined);

/** The folder with the home of `gpg`, and the socket beside that. */
const gpgFolder = ({ gpgHome }: Given) => (gpgHome === null ? undefined : PosixPath.parent(gpgHome.home));

/** Whoever follows a command, and is told what comes of its keys. */
export interface Follower {
  /** What the agent is to be told of a key that it did not get. */
  readonly onRefused: (why: string) => void;
  /** Must not be shown from now on. */
  readonly hide: (values: ReadonlyArray<string>) => void;
}

/** What commands were given of credentials: kept with them, so that they go on with it after a restart. */
export const makeTerminalGiven = Effect.fn("makeTerminalGiven")(function* () {
  const store = yield* TerminalStore;
  const secrets = yield* Secrets;
  const forwarding = yield* KeyForwarding;
  const hosts = yield* KnownHosts;
  const leaves = yield* KeyLeaves;
  const commitSigning = yield* makeCommitSigning();
  const searchSops = yield* makeSopsSearch();
  const gpgHomes = yield* makeGpgHomes();

  const digest = yield* Digest.Digest;
  const rsa = yield* RsaKeys;

  const nameOf = Effect.fnUntraced(function* (hostKey: Uint8Array) {
    const host = yield* hosts.named(hostKey);
    return { host: host ?? null, hostKey: yield* Effect.provideService(fingerprintOf(hostKey), Digest.Digest, digest) };
  });
  /** What a signature is for, with names for hosts that Loft knows. */
  const useOf = Effect.fnUntraced(function* (signing: Signing): Effect.fn.Return<KeyUse> {
    const via = yield* Effect.forEach(signing.via, (key) =>
      Effect.map(nameOf(key), ({ host, hostKey }) => host ?? hostKey),
    );
    if (signing._tag === "Signature") {
      return { ...signing, via };
    }
    const { user, hostKey } = signing;
    const known = hostKey === undefined ? { host: null, hostKey: null } : yield* nameOf(hostKey);
    return { _tag: "SignIn", user, ...known, via };
  });

  const seal = Effect.fnUntraced(function* (id: Terminal.TerminalId, given: Given) {
    return given === NOTHING_GIVEN
      ? null
      : yield* secrets.seal(Redacted.make(yield* Effect.orDie(encodeGiven(given))), terminalPlace(id));
  });
  /** Has somebody decide about a use of a key for a command. */
  const askFor = Effect.fnUntraced(function* (
    { threadId, callId, title }: StoredTerminal,
    { name: at }: Environment.Environment,
    ref: CredentialRef,
    use: KeyUse,
    onRefused: Follower["onRefused"],
  ) {
    if (threadId === null || callId === null) {
      return false;
    }
    const leave = yield* leaves.ask({ threadId, callId, ref, use, at, command: title });
    if (!leave.isAllowed) {
      onRefused(leave.why);
    }
    return leave.isAllowed;
  });

  /** What Git finds in the environment of a command. */
  const commitsEnv = Effect.fnUntraced(function* (
    row: StoredTerminal,
    environment: Environment.Environment,
    given: Given,
    asks: (ref: CredentialRef, signing: Signing) => Effect.Effect<boolean>,
  ) {
    const { config, signer, folder: before } = given.commits ?? NO_COMMITS;
    const folder =
      signer === null
        ? undefined
        : yield* commitSigning
            .open(environment, signer, before, (_name, wanted) => asks(signer.ref, wanted))
            .pipe(
              // A command is not kept from running for it. Its commits are not signed then.
              Effect.catchTags({ EnvironmentUnavailable: noSigning, FileFailed: noSigning }),
            );
    const kept =
      folder === undefined || before !== null || given.commits === undefined
        ? given
        : { ...given, commits: { ...given.commits, folder } };
    if (kept !== given) {
      yield* orDieAway(asked(store.change(row.id, { sealed: yield* seal(row.id, kept) })));
    }
    const all = configEnv({ ...config, ...(folder === undefined ? {} : signingConfig(folder, signer ?? {})) });
    return {
      kept,
      signingFolder: folder,
      env: Object.fromEntries(Object.entries(all).map(([key, value]) => [key, Redacted.make(value)])),
      // One for the command alone goes with it.
      sockets: folder !== undefined && signer?.isAsked === true ? [socketIn(folder)] : [],
    };
  });

  return {
    seal,
    of: Effect.fnUntraced(function* ({ id, sealed }: StoredTerminal) {
      return sealed === null
        ? NOTHING_GIVEN
        : yield* Effect.orDie(
            Effect.flatMap(secrets.open(sealed, terminalPlace(id)), (text) => decodeGiven(Redacted.value(text))),
          );
    }),
    /**
     * Forgets what a terminal was given, once nobody follows it any more. Not when it is stopped: in an environment that
     * does not answer it runs on, and what it prints until it is reached must still be masked.
     */
    forget: (id: Terminal.TerminalId) => orDieAway(asked(store.change(id, { sealed: null }))),
    /**
     * Lets a command sign with the keys it was given, for as long as it is followed, and answers what is in its
     * environment, and how what was made there is taken away once it has ended. A command that runs already finds the agent where it was before the restart.
     */
    equip: Effect.fnUntraced(function* (
      row: StoredTerminal,
      environment: Environment.Environment,
      first: Given,
      { onRefused, hide }: Follower,
    ) {
      const asks = (ref: CredentialRef, signing: Signing) =>
        Effect.flatMap(useOf(signing), (use) => askFor(row, environment, ref, use, onRefused));
      const {
        kept: withCommits,
        env: ofGit,
        sockets: ofCommits,
        signingFolder,
      } = first.commits === undefined
        ? { kept: first, env: {}, sockets: [], signingFolder: undefined }
        : yield* commitsEnv(row, environment, first, asks);
      let given = withCommits;
      const keep = Effect.fnUntraced(function* (more: Partial<Given>) {
        given = { ...given, ...more };
        yield* orDieAway(asked(store.change(row.id, { sealed: yield* seal(row.id, given) })));
      });
      /** Serves something there that the command finds by a variable. */
      const offer = Effect.fnUntraced(function* (
        socket: string,
        serve: Parameters<KeyForwarding["Service"]["offer"]>[1]["serve"],
      ) {
        const offered = forwarding.offer(environment, { socket, serve });
        // What it prints is not lost for the lack of a key.
        yield* row.keptId === null
          ? offered
          : Effect.forkScoped(Effect.retry(offered, Schedule.spaced(Duration.seconds(5))));
      });

      const mayOpen: MayOpen = Effect.fnUntraced(function* (ref, encrypted, key) {
        const files = yield* searchSops(environment, { cwd: row.cwd ?? "~", command: row.command ?? "" }, encrypted);
        const fileKey = yield* Effect.provideService(
          fingerprintOf(new TextEncoder().encode(flat(encrypted))),
          Digest.Digest,
          digest,
        );
        const use = { _tag: "Opening", fileKey, files: files.map(({ name }) => name) } as const;
        if (!(yield* askFor(row, environment, ref, use, onRefused))) {
          return false;
        }
        // Before the command has the key, so before it can print any of them.
        const values = files.flatMap(({ text }) => secretsIn(text, key));
        hide(values);
        yield* keep({ hidden: [...given.hidden, ...values.map((value) => Redacted.make(value))] });
        return true;
      });
      const { openers } = given;
      const sopsSocket =
        openers.length === 0 ? null : (given.sopsSocket ?? (yield* forwarding.makeSocket(environment)));
      if (sopsSocket !== null) {
        if (given.sopsSocket === null) {
          yield* keep({ sopsSocket });
        }
        yield* offer(sopsSocket, (path) => serveSopsKeys(path, openers, mayOpen));
      }

      const { gpg } = given;
      /** A new one, and noted before the command begins. */
      const makeGpgHome = Effect.fnUntraced(function* () {
        const made = yield* forwarding.makeSocket(environment);
        const gpgHome = yield* gpgHomes.make(environment, PosixPath.parent(made), gpg);
        yield* keep({ gpgHome });
        return gpgHome;
      });
      if (gpg.length > 0) {
        const { home, version } = given.gpgHome ?? (yield* makeGpgHome());
        const mayUse: MayUseGpg = (ref, does) => askFor(row, environment, ref, { _tag: "Unseen", does }, onRefused);
        yield* offer(socketIn(PosixPath.parent(home)), (path) =>
          Effect.provideService(serveGpgAgent(path, { keys: gpg, version, mayUse }), RsaKeys, rsa),
        );
      }
      const folder = gpgFolder(given);

      const { keys: before, signers } = given;
      /** Takes away what was made for it, once it has ended. */
      const clearing = (sockets: ReadonlyArray<string>) =>
        Effect.andThen(
          // First, as the folder tells where that is. The folder goes also if this does not.
          folder === undefined
            ? Effect.void
            : gpgHomes.clear(environment, folder).pipe(Effect.retry(ONCE_MORE), Effect.ignore),
          Effect.forEach(sockets, (socket) => Effect.retry(forwarding.removeSocket(environment, socket), ONCE_MORE), {
            concurrency: "unbounded",
            discard: true,
          }),
        );
      const env = {
        ...given.env,
        ...ofGit,
        ...(sopsSocket === null ? {} : { SOPS_KEYSERVICE: Redacted.make(`unix://${sopsSocket}`) }),
        ...(given.gpgHome === null ? {} : { GNUPGHOME: Redacted.make(given.gpgHome.home) }),
      };
      const sockets = [
        ...ofCommits,
        ...(sopsSocket === null ? [] : [sopsSocket]),
        ...(folder === undefined ? [] : [socketIn(folder)]),
      ];
      const prepared = (ssh?: string) => {
        if (environment.target._tag !== "Local" || row.callId === null) {
          return env;
        }
        const read = [
          ...(signingFolder === undefined ? [] : [signingFolder]),
          ...(sopsSocket === null ? [] : [PosixPath.parent(sopsSocket)]),
          ...(ssh === undefined ? [] : [PosixPath.parent(ssh)]),
        ];
        return {
          ...env,
          LOFT_SANDBOX_KEYS: Redacted.make(
            encodeSandboxKeys({ read, ...(folder === undefined ? {} : { gpg: folder }) }),
          ),
        };
      };
      if (before.length === 0 && signers.length === 0) {
        return { env: prepared(), clear: clearing(sockets) };
      }
      const keys: ReadonlyArray<OfferedKey> = [
        ...before.map((key) => ({ name: "", key })),
        ...signers.map(({ ref, key }) => ({ name: ref, key })),
      ];
      const maySign: MaySign = Effect.fnUntraced(function* (name, signing) {
        const signer = signers.find(({ ref }) => ref === name);
        // It was let sign anything as it began.
        return signer === undefined || (yield* asks(signer.ref, signing));
      });
      const socket = given.socket ?? (yield* forwarding.makeSocket(environment));
      if (given.socket === null) {
        yield* keep({ socket });
      }
      yield* offer(socket, (path) => serveAgent(path, Effect.succeed(keys), maySign));
      return {
        env: { ...prepared(socket), SSH_AUTH_SOCK: Redacted.make(socket) },
        clear: clearing([...sockets, socket]),
      };
    }),
  };
});
export type TerminalGiven = Effect.Success<ReturnType<typeof makeTerminalGiven>>;
