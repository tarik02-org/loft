import { createServer } from "node:net";
import type { Server } from "node:net";
import * as Effect from "effect/Effect";

/** A shard can move while a process is suspended. Linux holds this abstract address until close or process death. */
export const acquire = (path: string) =>
  Effect.acquireRelease(
    Effect.callback<Server, NodeJS.ErrnoException>((resume) => {
      const lock = createServer((socket) => socket.destroy());
      lock.once("error", (error) => resume(Effect.fail(error)));
      lock.listen({ path, exclusive: true }, () => resume(Effect.succeed(lock)));
    }),
    (lock) =>
      Effect.callback<void>((resume) => {
        lock.close(() => resume(Effect.void));
      }),
  );
