import type { Socket } from "node:net";
import { connect } from "node:tls";
import type { ConnectionOptions, TLSSocket } from "node:tls";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Nobody answers TLS there, or not with a certificate that is trusted. */
export class TlsFailed extends Schema.TaggedError<TlsFailed>()("TlsFailed", {
  detail: Schema.String,
  /** What Node calls it, such as `CERT_HAS_EXPIRED`. */
  code: Schema.NullOr(Schema.String),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

/** TLS over a connection that leads there already, such as one of `makePortSockets`. That closes with it, and it with that. */
export const tlsOver = (under: Socket, options: Omit<ConnectionOptions, "path" | "port" | "socket">) =>
  Effect.callback<TLSSocket, TlsFailed>((resume) => {
    const socket = connect({ ...options, socket: under });
    socket.once("secureConnect", () => {
      resume(Effect.succeed(socket));
    });
    // Of what goes wrong later, whoever has the socket hears from that.
    socket.on("error", (cause: NodeJS.ErrnoException) => {
      resume(Effect.fail(new TlsFailed({ detail: cause.message, code: cause.code ?? null, cause })));
    });
    socket.once("close", () => {
      under.destroy();
      resume(Effect.fail(new TlsFailed({ detail: "The connection was closed", code: null })));
    });
    under.once("close", () => {
      socket.destroy();
    });
    // It has no handle of the system, and TLS takes such a socket for one that is still to connect.
    under.emit("connect");
    return Effect.sync(() => {
      socket.destroy();
      under.destroy();
    });
  });
