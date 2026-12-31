import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as Effect from "effect/Effect";
import * as Socket from "effect/socket/Socket";
import { Client } from "yamux-js";

import type { FakeSession, Proxy } from "./apertureSessions.ts";

type Rule = NonNullable<typeof Proxy.Type>["rules"][number];

/** Whether a rule is about a connection, as Aperture has it. */
const isAbout = ({ match }: Rule, host: string, port: number): boolean => {
  const [, name = "", only] = /^(.*?)(?::(\d+))?$/.exec(match) ?? [];
  const isIt =
    name === host ||
    // It is never about what a page means its own machine by.
    (name === "*" && host !== "localhost" && !host.endsWith(".localhost") && !host.startsWith("127.")) ||
    (name.startsWith("*.") && host.endsWith(name.slice(1))) ||
    (name === "127.0.0.0/8" && host.startsWith("127."));
  return isIt && (only === undefined || Number(only) === port);
};

/** The session's end of a tunnel, by an implementation that is not Loft's. */
export const attach = Effect.fnUntraced(function* (session: FakeSession, socket: Socket.Socket) {
  const client = new Client({ enableKeepAlive: false }).setMaxListeners(0);
  const wire = yield* NodeSocket.fromDuplex(Effect.succeed(client));
  const [near, far] = [yield* Socket.readerBytes(wire), yield* Socket.readerBytes(socket)];
  const [toNear, toFar] = [yield* wire.writer, yield* socket.writer];
  session.tunnel = client;
  return yield* Effect.raceFirst(
    Effect.forever(Effect.flatMap(near, toFar.writeAll)),
    Effect.forever(Effect.flatMap(far, toNear.writeAll)),
  );
});

/**
 * What a page of a session's browser is answered at an address, by the session's routing: the text, or nothing if it
 * did not come through.
 */
export const visit = Effect.fnUntraced(function* (session: FakeSession | undefined, address: string) {
  const { hostname, port, protocol, pathname } = new URL(address);
  const at = port === "" ? (protocol === "https:" ? 443 : 80) : Number(port);
  const rule = session?.proxy?.rules.find((one) => isAbout(one, hostname, at));
  const upstream = session?.proxy?.upstreams?.[rule?.via ?? ""];
  if (upstream !== undefined) {
    return `through ${upstream.url}${upstream.auth === undefined ? "" : ` with ${upstream.auth}`}`;
  }
  if (
    session?.tunnel === undefined ||
    rule?.via !== "local" ||
    ((protocol === "https:") !== (rule.tls === true) && rule.to !== undefined)
  ) {
    return undefined;
  }
  const [host = "", to = String(at)] = (rule.to ?? hostname).split(":");
  const name = new TextEncoder().encode(host);
  const asked = Uint8Array.of(5, 1, 0, 5, 1, 0, 3, name.length, ...name, Number(to) >> 8, Number(to) & 255);
  const request = new TextEncoder().encode(
    `GET ${pathname} HTTP/1.1\r\nHost: ${hostname}\r\nConnection: close\r\n\r\n`,
  );
  const socket = yield* NodeSocket.fromDuplex(Effect.succeed(session.tunnel.open()));
  const pull = yield* Socket.readerBytes(socket);
  const { write } = yield* socket.writer;
  yield* write(asked);
  let text = "";
  yield* pull.pipe(
    Effect.tap((all) => {
      const isFirst = text === "";
      text += all.map((bytes) => new TextDecoder("latin1").decode(bytes)).join("");
      return isFirst ? write(request) : Effect.void;
    }),
    Effect.forever,
    Effect.ignore,
  );
  // Two bytes that greet and ten that answer, of which the second says whether it is through.
  return text.charCodeAt(3) === 0 ? text.slice(12).split("\r\n\r\n").slice(1).join("") : undefined;
}, Effect.scoped);
