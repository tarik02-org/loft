import { createServer as create } from "node:http";
import type { RequestListener, ServerOptions } from "node:http";
import { Server } from "node:net";
import type { Socket } from "node:net";
import { createSecureContext, TLSSocket } from "node:tls";
import type { SecureContext } from "node:tls";
import * as Redacted from "effect/Redacted";

import { OWN_TLS } from "../site/Site.ts";
import type { Answering } from "../secrets/OwnTls.ts";

/** Who hears of requests before one is answered: this file, and Effect, which would say 503 if it were alone. */
const WAITING = 2;
/** What a connection over TLS begins with, and none of HTTP. */
const HANDSHAKE = 0x16;

/**
 * Node's server, which the layers of Effect's HTTP server are given. It answers HTTP and TLS at one port, and can give that
 * over to another process.
 */
export const createServer = (options: ServerOptions & { readonly headersTimeout: number }) => {
  const server = create(options);
  /** All connections but WebSockets, also those over which nothing is asked just now. */
  const kept = new Set<Socket>();
  /** Those that came before anybody was there to answer them. */
  const early: Array<Parameters<RequestListener>> = [];
  /** Those that began TLS before it was known with what to answer. */
  const unanswered: Array<Socket> = [];
  let own: { readonly secureContext: SecureContext; readonly pin: string } | "unknown" | "none" = "unknown";
  /** By which key each has been answered. */
  const pins = new WeakMap<Socket, string>();
  /** Only this file says it: what a request has under this name is not believed. */
  const mark = ({ headers, socket }: Parameters<RequestListener>[0]) => {
    const pin = pins.get(socket);
    if (pin === undefined) {
      delete headers[OWN_TLS];
    } else {
      headers[OWN_TLS] = pin;
    }
  };
  let isOver = false;
  let whenDone: (() => void) | undefined;
  const forget = (socket: Socket) => {
    kept.delete(socket);
    if (kept.size === 0) {
      whenDone?.();
    }
  };
  const keep = (socket: Socket) => {
    kept.add(socket);
    socket.once("close", () => {
      forget(socket);
    });
  };

  // Node's own, which reads HTTP from what it is given: a connection that is plain, or what comes out of one that is not.
  const [read] = server.listeners("connection");
  server.removeAllListeners("connection");
  const secure = (plain: Socket) => {
    if (own === "unknown") {
      unanswered.push(plain);
      return;
    }
    if (own === "none") {
      plain.destroy();
      return;
    }
    const { secureContext, pin } = own;
    const socket = new TLSSocket(plain, { isServer: true, secureContext, ALPNProtocols: ["http/1.1"] });
    pins.set(socket, pin);
    keep(socket);
    forget(plain);
    socket.once("close", () => {
      plain.destroy();
    });
    read?.call(server, socket);
  };
  server.on("connection", (socket: Socket) => {
    keep(socket);
    // Before Node.js hears of it, nobody else would.
    socket.on("error", () => {
      socket.destroy();
    });
    const tooLate = () => {
      socket.destroy();
    };
    socket.setTimeout(options.headersTimeout, tooLate);
    socket.once("readable", () => {
      socket.setTimeout(0, tooLate);
      // SAFETY: nobody has set an encoding, so it is bytes.
      const first = socket.read() as Buffer | null;
      if (first === null) {
        socket.destroy();
        return;
      }
      socket.unshift(first);
      if (first[0] === HANDSHAKE) {
        secure(socket);
      } else {
        read?.call(server, socket);
      }
    });
  });

  server.on("request", (request, response) => {
    mark(request);
    if (server.listenerCount("request") <= WAITING) {
      early.push([request, response]);
      return;
    }
    if (isOver) {
      response.setHeader("connection", "close");
    }
  });
  return {
    server,
    /** Has those answered that came too early. */
    begin: () => {
      // Not before: with somebody who hears of them, Node.js would leave WebSockets that come too early to them.
      server.prependListener("upgrade", (request, socket: Socket) => {
        mark(request);
        forget(socket);
      });
      for (const [request, response] of early.splice(0)) {
        server.emit("request", request, response);
      }
    },
    /** With what TLS is answered from now on; with nothing where a proxy does that. */
    answerTls: (answering: Answering | undefined) => {
      own =
        answering === undefined
          ? "none"
          : {
              secureContext: createSecureContext({
                cert: answering.certificates,
                key: Redacted.value(answering.key),
              }),
              pin: answering.pin,
            };
      for (const socket of unanswered.splice(0)) {
        secure(socket);
      }
    },
    /** Takes no connection any more. Those that are open end with their next answer, but for WebSockets. */
    giveOver: () => {
      isOver = true;
      // Not by the method of the HTTP server: that cuts off connections that nothing is asked over just now, and with
      // them the request that somebody is sending at this moment.
      Server.prototype.close.call(server);
    },
    /**
     * Calls once none of these is left. One over which nothing is asked any more is ended by Node.js after some seconds,
     * as whoever keeps it was told.
     */
    onDone: (done: () => void) => {
      whenDone = done;
      if (kept.size === 0) {
        done();
      }
    },
  };
};
