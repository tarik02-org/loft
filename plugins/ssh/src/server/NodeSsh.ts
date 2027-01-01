import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { connectionOver, HostClosed } from "@loft/plugin/server/PortConnection";
import type { HostPort } from "@loft/plugin/server/PortConnection";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import type * as Scope from "effect/Scope";
import ssh2 from "ssh2";
import type { Client, ClientChannel, SFTPWrapper } from "ssh2";

import { HostProblem } from "../Host.ts";
import type { StoredHost } from "./HostStore.ts";
import type { SignIn } from "./signIns.ts";

// A connection of Loft's own to a host, for what is no shell: files, and commands of agents. The person's shell is `ssh`
// itself, as that outlives this server: `ShellsLive.ts`.

export interface Hop {
  readonly host: StoredHost;
  readonly signIn: SignIn;
}

/** So long a host has to let Loft in, in milliseconds. */
const PATIENCE = 20_000;

const problem = (detail: string) => new HostProblem({ detail });

/** What a host with such a key is asked to show, so that it does not show another one that it has as well. */
const ALGORITHMS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "ssh-rsa": ["rsa-sha2-512", "rsa-sha2-256"],
};

const notLetIn = ({ host: { name }, signIn: { password, how } }: Hop) =>
  problem(
    how._tag === "Password" && password === undefined
      ? `${name} asks for its password in the terminal. Choose a key or a login for it, and Loft can sign in by itself.`
      : `${name} did not let Loft in with its key or password. Its terminal says more.`,
  );

/** The words of the library say what went wrong, and not where. */
const refusalOf = (hop: Hop, error: Error & { readonly level?: string }) =>
  error.level === "client-authentication" ? notLetIn(hop) : problem(`${hop.host.name}: ${error.message}`);

/** Signs in at one, over a connection to the one before it if there is one. */
const signIn = (hop: Hop, sock: ClientChannel | undefined): Effect.Effect<Client, HostProblem, Scope.Scope> => {
  const { host, signIn: by } = hop;
  const [type = "", trusted = ""] = host.key?.split(" ") ?? [];
  const password = by.password === undefined ? undefined : Redacted.value(by.password);
  return Effect.acquireRelease(
    Effect.callback<Client, HostProblem>((resume) => {
      const client = new ssh2.Client();
      let isAnother = false;
      client.on("ready", () => {
        resume(Effect.succeed(client));
      });
      client.on("error", (error) => {
        resume(
          Effect.fail(
            isAnother
              ? problem(`${host.name} shows another key than the one that you trusted. Its terminal shows the new one.`)
              : refusalOf(hop, error),
          ),
        );
      });
      client.on("close", () => {
        resume(Effect.fail(problem(`${host.name} closed the connection`)));
      });
      client.on("keyboard-interactive", (_name, _instructions, _language, prompts, answer) => {
        const isForPassword = prompts.every(({ prompt }) => /password/i.test(prompt));
        if (prompts.length === 0) {
          answer([]);
        } else if (isForPassword && password !== undefined) {
          answer(prompts.map(() => password));
        } else {
          resume(
            Effect.fail(
              isForPassword
                ? notLetIn(hop)
                : problem(`${host.name} asks for more than a password, so only its terminal gets there.`),
            ),
          );
          client.end();
        }
      });
      client.connect({
        ...(sock === undefined ? { host: host.address, port: host.port } : { sock }),
        username: host.user,
        ...(by.how._tag === "Key" ? { agent: by.how.socket } : {}),
        ...(password === undefined ? {} : { password }),
        tryKeyboard: true,
        algorithms: { serverHostKey: [...(ALGORITHMS[type] ?? [type])] as Array<ssh2.ServerHostKeyAlgorithm> },
        hostVerifier: (key: Buffer) => {
          isAnother = key.toString("base64") !== trusted;
          return !isAnother;
        },
        readyTimeout: PATIENCE,
        keepaliveInterval: 15_000,
      });
      return Effect.sync(() => {
        client.destroy();
      });
    }),
    (client) =>
      Effect.sync(() => {
        client.end();
      }),
  );
};

const forward = <E>(
  client: Client,
  host: string,
  port: number,
  refused: (error: Error & { readonly reason?: unknown }) => E,
) =>
  Effect.callback<ClientChannel, E>((resume) => {
    client.forwardOut("127.0.0.1", 0, host, port, (error, channel) => {
      resume(error instanceof Error ? Effect.fail(refused(error)) : Effect.succeed(channel));
    });
  });
const throughTo = (client: Client, before: Hop, { host }: Hop) =>
  forward(client, host.address, host.port, ({ message }) =>
    problem(`${before.host.name} does not get to ${host.name}: ${message}`),
  );

/** What a server answers that forwards for nobody: RFC 4254, 5.1. */
const PROHIBITED = 1;
/** Connects from a host to another one, whose name it looks up itself, until the scope closes. */
export const reachFrom = Effect.fn("NodeSsh.reachFrom")(function* (client: Client, { host, port }: HostPort) {
  const opening = forward(
    client,
    host,
    port,
    (error) =>
      new HostClosed({
        detail:
          error.reason === PROHIBITED
            ? "its SSH server lets nobody go out through it (AllowTcpForwarding)"
            : `${host}:${port} does not answer`,
      }),
  );
  const channel = yield* Effect.acquireRelease(opening, (open) => Effect.sync(() => void open.destroy()));
  const socket = yield* NodeSocket.fromDuplex(Effect.succeed(channel));
  return yield* Effect.catchTag(connectionOver(socket), "SocketError", ({ message }) =>
    Effect.fail(new HostClosed({ detail: message })),
  );
});

/** Signs in at the last of these, each reached through the one before. All of it ends with the scope. */
export const connectTo = Effect.fn("NodeSsh.connectTo")(function* (hops: ReadonlyArray<Hop>) {
  let before: { readonly client: Client; readonly hop: Hop } | undefined;
  const last = hops.at(-1);
  for (const hop of hops) {
    const sock = before === undefined ? undefined : yield* throughTo(before.client, before.hop, hop);
    const signingIn = signIn(hop, sock);
    before = {
      hop,
      client: yield* hop === last || last === undefined
        ? signingIn
        : Effect.catchTag(signingIn, "HostProblem", ({ detail }) =>
            problem(
              `${last.host.name} is reached through ${hop.host.name}, and Loft got no further than that: ${detail}`,
            ),
          ),
    };
  }
  return before === undefined ? yield* problem("There is no host to connect to") : before.client;
});

/** Answers whether it was closed since, by whoever. */
export const endingOf = (client: Client): (() => boolean) => {
  let hasEnded = false;
  client.once("close", () => {
    hasEnded = true;
  });
  return () => hasEnded;
};

export const openSftp = (client: Client, name: string): Effect.Effect<SFTPWrapper, HostProblem> =>
  Effect.callback((resume) => {
    client.sftp((error, sftp) => {
      resume(
        error instanceof Error ? Effect.fail(problem(`${name} has no SFTP: ${error.message}`)) : Effect.succeed(sftp),
      );
    });
  });

/** How a command came to its end: one that was killed there has no exit code. */
export interface Ended {
  readonly exitCode: number | null;
}

/** Runs a command as the user's shell there does, with nothing to read. It is let go of, and not stopped, by an interruption. */
export const execute = (
  client: Client,
  name: string,
  command: string,
  on: { readonly stdout: (bytes: Uint8Array) => void; readonly stderr: (bytes: Uint8Array) => void },
): Effect.Effect<Ended, HostProblem> =>
  Effect.callback((resume) => {
    let running: ClientChannel | undefined;
    let isLetGo = false;
    client.exec(command, (error, channel) => {
      if (error instanceof Error) {
        resume(Effect.fail(problem(`${name} runs no commands: ${error.message}`)));
        return;
      }
      if (isLetGo) {
        channel.close();
        return;
      }
      running = channel;
      let ended: Ended | undefined;
      channel.on("exit", (code: number | null) => {
        ended = { exitCode: code };
      });
      channel.on("close", () => {
        resume(
          ended === undefined
            ? Effect.fail(problem(`${name} closed the connection, and nobody knows how far the command got`))
            : Effect.succeed(ended),
        );
      });
      channel.on("data", on.stdout);
      channel.stderr.on("data", on.stderr);
      channel.end();
    });
    return Effect.sync(() => {
      isLetGo = true;
      running?.close();
    });
  });
