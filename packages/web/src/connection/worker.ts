/* oxlint-disable unicorn/require-post-message-target-origin -- a service worker is of this origin, and takes none */
import * as Effect from "effect/Effect";

import { log } from "@loft/client/telemetry/log";
import type { Said } from "../../worker/shell.ts";

// The service worker of `worker/sw.ts`. Browsers have none for pages without TLS, except on this machine: there the app
// does without, and nobody is told.

/** As `worker/sw.ts` names what it keeps. The server takes it away by the same name: `http/webRoutes.ts`. */
const KEPT = "loft-";

export const startWorker: Effect.Effect<void> = Effect.gen(function* () {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) {
    return;
  }
  yield* Effect.tryPromise(() => navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }));
  const { active } = yield* Effect.tryPromise(() => navigator.serviceWorker.ready);
  // It looks whether it has all that it needs.
  active?.postMessage("here" satisfies Said);
}).pipe(
  Effect.catchTag("UnknownError", ({ cause }) =>
    Effect.sync(() => {
      log.info("The browser took no service worker", { error: cause });
    }),
  ),
);

/** Has it keep the page as the server gives it by now, as with other plugins in it. */
export const keepPage: Effect.Effect<void> = Effect.gen(function* () {
  if ("serviceWorker" in navigator) {
    const { active } = yield* Effect.promise(() => navigator.serviceWorker.ready);
    active?.postMessage("other page" satisfies Said);
  }
});

/** Has it keep what the page has loaded ahead too, so that all of the app opens without a connection. */
export const keepParts: Effect.Effect<void> = Effect.gen(function* () {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  const { active } = yield* Effect.promise(() => navigator.serviceWorker.ready);
  // Vite names each file that it loads in the head.
  const links = document.head.querySelectorAll<HTMLLinkElement>("link[rel=modulepreload], link[rel=stylesheet]");
  const parts = [...links].map(({ href }) => new URL(href)).map(({ pathname, search }) => `${pathname}${search}`);
  active?.postMessage({ parts } satisfies Said);
});

/** Takes it away with all that it kept. The next sign-in brings it back. */
export const removeWorker: Effect.Effect<void> = Effect.gen(function* () {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  const registrations = yield* Effect.promise(() => navigator.serviceWorker.getRegistrations());
  yield* Effect.forEach(registrations, (registration) => Effect.promise(() => registration.unregister()), {
    concurrency: "unbounded",
  });
  const names = yield* Effect.promise(() => caches.keys());
  yield* Effect.forEach(
    names.filter((name) => name.startsWith(KEPT)),
    (name) => Effect.promise(() => caches.delete(name)),
    { concurrency: "unbounded" },
  );
});
