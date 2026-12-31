// Takes itself away, with all that the app's worker (`packages/web/worker/sw.ts`) kept, where a server has no app any
// more. Browsers ask for a newer worker with each page they open.

addEventListener("install", () => skipWaiting());

addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith("loft-")).map((name) => caches.delete(name))))
      .then(() => registration.unregister()),
  );
});
