import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";

/** The connection broke off before both sides had said all. */
export class PortLost extends Schema.TaggedError<PortLost>()("PortLost", {
  /** For the log. */
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** Nobody listens there. */
export class PortClosed extends Schema.TaggedError<PortClosed>()("PortClosed", {
  port: Schema.Int,
}) {
  override get message(): string {
    return `Nothing listens on port ${this.port}`;
  }
}

/** Another host does not answer from there, or nobody there may ask it. */
export class HostClosed extends Schema.TaggedError<HostClosed>()("HostClosed", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}

/** A host by its name or address, as whoever connects to it writes it, and a port of it. */
export interface HostPort {
  readonly host: string;
  readonly port: number;
}

/** A connection, as bytes both ways. Neither way runs ahead of who takes from it. */
export interface PortConnection {
  /** Ends when the other side has said all. */
  readonly output: Stream.Stream<Uint8Array, PortLost>;
  /** Tells the other side when that was all. */
  readonly input: Sink.Sink<void, Uint8Array, never, PortLost>;
}

const isEnd = ({ reason }: Socket.SocketError) => reason._tag === "SocketCloseError" && reason.code === 1000;
const lost = (cause: Socket.SocketError) => new PortLost({ cause });
/** The connection that a socket is, one that lets either side go on once the other has said all. */
export const connectionOver = Effect.fnUntraced(function* (socket: Socket.Socket) {
  const pull = yield* Socket.readerBytes(socket);
  const connection: PortConnection = {
    output: Stream.fromPull(
      Effect.succeed(
        Effect.catchTag(pull, "SocketError", (error) => Effect.fail(isEnd(error) ? Cause.Done() : lost(error))),
      ),
    ),
    input: Sink.unwrap(
      Effect.map(socket.writer, ({ writeAll }) =>
        Sink.forEachArray((all) => Effect.catchTag(writeAll(all), "SocketError", (error) => Effect.fail(lost(error)))),
      ),
    ),
  };
  return connection;
});
