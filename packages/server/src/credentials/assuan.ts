import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

import { AgentNotServed } from "./SshAgent.ts";

// Assuan, which the programs of GnuPG speak with each other: lines, each a command or a part of an answer.

/** Of the protocol itself, with the end of the line. */
const LONGEST_LINE = 1000;
/** Before it is written with signs for what a line cannot have in it. */
const DATA_IN_LINE = 300;

/** What makes no sense, or is too long, which ends the connection. */
class Senseless extends Schema.TaggedError<Senseless>()("Senseless", {}) {}

/** Why a command was not done, by the numbers of libgpg-error, which `gpg` has words for. */
export class Refusal extends Schema.TaggedError<Refusal>()("Refusal", {
  code: Schema.Finite,
  message: Schema.String,
}) {}
const FROM_AGENT = 4 << 24;
const refusal = (code: number, message: string) => new Refusal({ code: FROM_AGENT + code, message });
export const REFUSALS = {
  noSecretKey: refusal(17, "No secret key"),
  notSupported: refusal(60, "Not supported"),
  cancelled: refusal(99, "It was not allowed"),
  forbidden: refusal(251, "Forbidden"),
  unknown: refusal(275, "Unknown IPC command"),
  wrong: refusal(280, "IPC parameter error"),
};

interface Conversation {
  /** One line that begins with `S`. */
  readonly status: (text: string) => Effect.Effect<void, Socket.SocketError>;
  readonly data: (bytes: Uint8Array) => Effect.Effect<void, Socket.SocketError>;
  /** Asks the program for more, up to so many bytes. */
  readonly inquire: (name: string, most: number) => Effect.Effect<Buffer, Refusal | Senseless | Socket.SocketError>;
}
/** Does a command, whose word is in capitals. */
export type Obey = (
  word: string,
  rest: string,
  talk: Conversation,
) => Effect.Effect<void, Refusal | Senseless | Socket.SocketError>;

const written = (bytes: Uint8Array) =>
  Buffer.from(bytes)
    .toString("latin1")
    .replaceAll(/[%\r\n]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
const readData = (text: string) =>
  Buffer.from(
    text.replaceAll(/%([0-9a-f]{2})/gi, (_all, code: string) => String.fromCharCode(Number.parseInt(code, 16))),
    "latin1",
  );

/** Serves at a socket until the scope closes. Each connection has a state of its own, which `begin` makes. */
export const serveAssuan = Effect.fn("serveAssuan")(function* (path: string, begin: () => Obey) {
  const talk = Effect.fnUntraced(
    function* (socket: Socket.Socket) {
      const pull = yield* Socket.readerBytes(socket);
      const { write } = yield* socket.writer;
      // As bytes, one character for each.
      let received = "";
      const nextLine = Effect.gen(function* () {
        let end = received.indexOf("\n");
        while (end === -1) {
          if (received.length > LONGEST_LINE) {
            return yield* new Senseless();
          }
          for (const chunk of yield* pull) {
            received += Buffer.from(chunk).toString("latin1");
          }
          end = received.indexOf("\n");
        }
        const line = received.slice(0, end).replace(/\r$/, "");
        received = received.slice(end + 1);
        return line;
      });
      const say = (line: string) => write(Buffer.from(`${line}\n`, "latin1"));
      const conversation: Conversation = {
        status: (text) => say(`S ${text}`),
        data: Effect.fnUntraced(function* (bytes) {
          for (let from = 0; from < bytes.length; from += DATA_IN_LINE) {
            yield* say(`D ${written(bytes.subarray(from, from + DATA_IN_LINE))}`);
          }
        }),
        inquire: Effect.fnUntraced(function* (name, most) {
          yield* say(`INQUIRE ${name}`);
          const parts: Array<Buffer> = [];
          let size = 0;
          for (;;) {
            const line = yield* nextLine;
            if (line === "END") {
              return Buffer.concat(parts);
            }
            if (line === "CAN") {
              return yield* REFUSALS.cancelled;
            }
            if (!line.startsWith("D ") || size > most) {
              return yield* new Senseless();
            }
            const part = readData(line.slice(2));
            size += part.length;
            parts.push(part);
          }
        }),
      };
      const obey = begin();
      yield* say("OK Pleased to meet you");
      for (;;) {
        const line = yield* nextLine;
        const [, word = "", rest = ""] = /^(\S+)\s*(.*)$/.exec(line) ?? [];
        if (word === "" || word.startsWith("#")) {
          continue;
        }
        if (word.toUpperCase() === "BYE") {
          yield* say("OK closing connection");
          return;
        }
        const said = yield* obey(word.toUpperCase(), rest, conversation).pipe(
          Effect.as("OK"),
          Effect.catchTag("Refusal", ({ code, message }) => Effect.succeed(`ERR ${code} ${message}`)),
        );
        yield* say(said);
      }
    },
    Effect.scoped,
    // It is over, or there is nothing more to say to it.
    Effect.catchTag(["SocketError", "Senseless"], () => Effect.void),
    Effect.catchDefect((defect) => Effect.logWarning("An agent for GPG broke off", { error: defect })),
  );
  const server = yield* NodeSocketServer.make({ path }).pipe(
    Effect.catchTag(
      "SocketServerError",
      ({ reason: { cause } }) =>
        new AgentNotServed({ message: cause instanceof Error ? cause.message : "It is taken" }),
    ),
  );
  yield* Effect.forkScoped(server.run(talk));
});
