import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { connect as connectOverTls } from "node:tls";
import { expect, it } from "@effect/vitest";

import { Certificates } from "../secrets/Certificates.ts";
import * as NodeCertificates from "./NodeCertificates.ts";
import { createServer } from "./NodeSharedPort.ts";

const ASKS = "GET / HTTP/1.1\r\nhost: loft.test\r\n\r\n";

it.live.each([
  { over: "HTTP", reach: (port: number) => connect(port, "127.0.0.1") },
  { over: "TLS", reach: (port: number) => connectOverTls({ port, host: "127.0.0.1", rejectUnauthorized: false }) },
])(
  "answers what is asked over a kept connection of $over as it gives over, and is done once that is closed",
  ({ reach }) =>
    Effect.gen(function* () {
      const http = createServer({ headersTimeout: 60_000 });
      const { server } = http;
      // Effect listens twice too.
      server.on("request", () => {});
      server.on("request", (_request, response) => response.end("tide"));
      yield* Effect.callback<void>((resume) => {
        server.listen(0, "127.0.0.1", () => {
          resume(Effect.void);
        });
      });
      const { certificate, key } = yield* (yield* Certificates).make;
      http.begin();
      http.answerTls({ certificates: certificate, key, pin: "" });
      // SAFETY: it listens at a port, and not at a path.
      const { port } = server.address() as AddressInfo;
      const socket = yield* Effect.acquireRelease(
        Effect.sync(() => reach(port)),
        (one) => Effect.sync(() => one.destroy()),
      );
      let said = "";
      socket.on("data", (bytes) => {
        said += String(bytes);
      });
      const answered = Effect.callback<void>((resume) => {
        socket.once("data", () => {
          resume(Effect.void);
        });
      });
      socket.write(ASKS);
      yield* answered;
      const ended = Effect.callback<void>((resume) => {
        socket.once("close", () => {
          resume(Effect.void);
        });
      });
      let isDone = false;
      http.giveOver();
      http.onDone(() => {
        isDone = true;
      });
      // Somebody may still ask something over it.
      expect(isDone).toBe(false);
      // It is on its way as the server gives over, which nobody has told the other side.
      socket.write(ASKS);
      yield* ended;
      expect(said.match(/HTTP\/1\.1 200/g)).toHaveLength(2);
      expect(said).toMatch(/connection: close/i);
      yield* Effect.sync(() => isDone).pipe(waitUntil("nobody to be left", (is) => is));
    }).pipe(Effect.provide(NodeCertificates.layer)),
);
