import * as NodeWS from "@effect/platform-node/NodeWS";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import type { ClusterApi } from "./api/ClusterApi.ts";
import { pathOf } from "./api/ClusterApi.ts";
import { refusal, saidShortly } from "./api/refusal.ts";
import type { ClusterRefusal } from "./api/refusal.ts";
import { statusInText } from "./api/status.ts";
import { nameOf } from "./object.ts";
import type { Ref } from "./object.ts";

/** The second one is for clusters from before 1.30. */
const PROTOCOLS = ["v5.channel.k8s.io", "v4.channel.k8s.io"];
/** The first byte of each message says what it is of. */
const CHANNELS = { stdout: 1, stderr: 2, end: 3 } as const;

/** What the last message says of how it ended. */
const endIn = (text: string, secret: Redacted.Redacted): Effect.Effect<number, ClusterRefusal> => {
  const { status, reason, message = "it ended without a reason", details } = statusInText(text);
  if (status === "Success") {
    return Effect.succeed(0);
  }
  const code = details?.causes?.find((one) => one.reason === "ExitCode")?.message;
  return reason === "NonZeroExitCode" && code !== undefined
    ? Effect.succeed(Number(code))
    : Effect.fail(refusal("Other", saidShortly(message, secret)));
};

export interface Exec {
  readonly pod: Ref;
  readonly container: string;
  /** A program and its arguments, as they are: no shell reads them. */
  readonly command: ReadonlyArray<string>;
}

/**
 * Runs a command in a container, with nothing to read. Answers its exit code. It is let go of by an interruption, and may
 * go on there: a cluster has no way to end it.
 */
export const execute = Effect.fn("execute")(function* (
  { address, connect, signedIn }: Pick<ClusterApi, "address" | "connect" | "signedIn">,
  { pod, container, command }: Exec,
  on: { readonly stdout: (bytes: Uint8Array) => void; readonly stderr: (bytes: Uint8Array) => void },
) {
  const { secret } = yield* signedIn;
  const socket = yield* connect;
  const path = UrlPath.segments(pathOf(pod.kind, pod.namespace, pod.name, "exec"));
  const url = new URL(UrlPath.make`${UrlPath.raw(address.replace(/^https:/, "wss:"))}/${path}`);
  url.search = new URLSearchParams([
    ...command.map((part) => ["command", part]),
    ["container", container],
    ["stdout", "true"],
    ["stderr", "true"],
  ]).toString();

  const lost = refusal(
    "Unclear",
    "The connection broke off, and nobody knows how far the command got. Look at how things are before you run it again.",
  );
  return yield* Effect.callback<number, ClusterRefusal>((resume) => {
    const ws = new NodeWS.WebSocket(url, PROTOCOLS, {
      headers: { authorization: `Bearer ${Redacted.value(secret)}` },
      createConnection: () => socket,
    });
    let hasBegun = false;
    const refused = (detail: string) => {
      resume(
        Effect.fail(
          hasBegun ? lost : refusal("Other", `${nameOf(pod)} runs no command: ${saidShortly(detail, secret)}`),
        ),
      );
    };
    ws.on("open", () => {
      hasBegun = true;
    });
    ws.on("message", (data: Buffer) => {
      const [channel, rest] = [data[0], data.subarray(1)];
      if (channel === CHANNELS.stdout) {
        on.stdout(rest);
      } else if (channel === CHANNELS.stderr) {
        on.stderr(rest);
      } else if (channel === CHANNELS.end) {
        resume(endIn(rest.toString("utf8"), secret));
      }
    });
    ws.on("unexpected-response", (request, response) => {
      const parts: Array<Buffer> = [];
      response.on("data", (part: Buffer) => parts.push(part));
      response.on("end", () => {
        const text = Buffer.concat(parts).toString("utf8");
        refused((statusInText(text).message ?? text) || `HTTP ${response.statusCode}`);
        request.destroy();
      });
    });
    ws.on("error", ({ message }) => {
      refused(message);
    });
    ws.on("close", () => {
      refused("the connection was closed");
    });
    return Effect.sync(() => {
      ws.terminate();
    });
  });
}, Effect.scoped);
