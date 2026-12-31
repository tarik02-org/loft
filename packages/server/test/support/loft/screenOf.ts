import type { TerminalId } from "@loft/domain/Terminal";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";

/** A page that shows the terminal, from its beginning. */
export const screenOf = Effect.fnUntraced(function* (
  host: string,
  headers: Readonly<Record<string, string>>,
  id: TerminalId,
) {
  let text = "";
  let ended: string | undefined;
  const socket = yield* Effect.acquireRelease(
    Effect.sync(() => new WebSocket(`ws://${host}/api/terminals/${id}/socket`, { headers })),
    (open) =>
      Effect.sync(() => {
        open.close();
      }),
  );
  socket.binaryType = "arraybuffer";
  // A question has no end of its line.
  const decoder = new TextDecoder();
  socket.addEventListener("message", ({ data }) => {
    if (typeof data === "string") {
      ended = data;
    } else {
      text += decoder.decode(data, { stream: true });
    }
  });
  yield* Effect.sync(() => socket.readyState).pipe(waitUntil("a socket", (state) => state === WebSocket.OPEN));
  return {
    type: (line: string) =>
      Effect.sync(() => {
        socket.send(JSON.stringify({ _tag: "Input", data: `${line}\r` }));
      }),
    shows: (what: string) => Effect.sync(() => text).pipe(waitUntil(what, (all) => all.includes(what))),
    ends: Effect.sync(() => ended).pipe(waitUntil("its end", (how) => how !== undefined)),
  };
});
