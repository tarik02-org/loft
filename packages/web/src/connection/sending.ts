import type { Place } from "@loft/client/connection/place";
import { ConnectionLost } from "@loft/client/connection/place";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

/** Sends a file from a page. `fetch` does not tell how much of it is there. */
export const sendFile: Place["sendFile"] = ({ method, path, body, onProgress }) =>
  Effect.callback((resume) => {
    if (!(body instanceof Blob)) {
      resume(Effect.die(new Error("A page sends only files and what is like them")));
      return undefined;
    }
    const sending = new XMLHttpRequest();
    sending.open(method, path);
    sending.upload.addEventListener("progress", ({ loaded, total }) => {
      onProgress(total === 0 ? 1 : loaded / total);
    });
    sending.addEventListener("load", () => {
      resume(Effect.succeed({ status: sending.status, says: sending.responseText }));
    });
    sending.addEventListener("error", () => {
      resume(Effect.fail(new ConnectionLost()));
    });
    sending.send(body);
    return Effect.sync(() => {
      sending.abort();
    });
  });

/** With a library that comes once there is a file to send. Without a connection that waits, as the file would. */
export const resumable: Place["resumable"] = (path, file) =>
  Effect.tryPromise(() => import("#/connection/resumable.ts")).pipe(
    Effect.retry(Schedule.spaced("1 second")),
    Effect.orDie,
    Effect.flatMap((sending) => sending.resumable(path, file)),
  );

/** What the library calls what it keeps in this browser. */
const KEPT = "tus::";

/** Which files were on their way is nobody's business after somebody has signed out. */
export const forgetSent = (): void => {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(KEPT)) {
      localStorage.removeItem(key);
    }
  }
};
