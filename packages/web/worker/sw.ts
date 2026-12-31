import type { MANY as Many, Pushed, Told, TRIAL as Trial } from "@loft/domain/Notification";

import type { Said, Shell } from "./shell.ts";

// The service worker: with it the app opens without the server, and then says that there is no connection.
//
// It keeps the page and the files with a hash in their names, which hold nothing of a person. Whatever is not named here
// goes past it, above all `/api`; WebSockets never come to a worker. The page is always asked of the server first, so a
// worker that is old, or wrong, does not keep an old app alive. See docs/internals/web-app.md.

declare const self: ServiceWorkerGlobalScope;
/** Put in by `build/worker.ts`. */
declare const LOFT_SHELL: Shell;

const { version } = LOFT_SHELL;
/** The app (`src/worker.ts`) and the server (`http/webRoutes.ts`) take all away that is called so. */
const PREFIX = "loft-";
const CACHE = `${PREFIX}${version}`;
const PAGE = "/";

/** A server that cannot be reached, as behind a VPN that is off, may not even refuse. */
const PATIENCE_MILLISECONDS = 5000;
/** What the server has at this address besides the app. */
const NOT_APP = /^\/(?:api|docs)(?:\/|$)/;
/** What a proxy says for a server that is away. */
const AWAY = new Set([502, 503, 504]);

/** Files that a page names, or loaded ahead, maybe before there was a worker to see it. */
async function keepParts(paths: ReadonlyArray<string>) {
  const cache = await caches.open(CACHE);
  await Promise.all(
    paths.map(async (path) => {
      // One that the version before has too goes with that one.
      if (path.startsWith("/assets/") && (await cache.match(path, { ignoreVary: true })) === undefined) {
        await cache.add(path);
      }
    }),
  );
}

/** The page in the place of the one before, once all is there that it needs to open. Without that, the one before stays. */
async function keepPage(page: Response) {
  // What only some pages need is kept once it was loaded.
  const html = (await page.clone().text()).replaceAll(/<link data-inside="[^>]*>/g, "");
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)].flatMap(
    ([, file]) => file ?? [],
  );
  if (!page.ok || files.length === 0) {
    throw new Error("This is no page of the app");
  }
  await keepParts(files);
  const cache = await caches.open(CACHE);
  await cache.put(PAGE, page);
}
/** As a browser asks for a page: only that one has the plugins in it that did not come with Loft. */
const keepShell = async () => keepPage(await fetch(PAGE, { cache: "no-store", headers: { accept: "text/html" } }));

/** Leaves the files of the version before too, as a tab may still ask for them. */
async function dropOld() {
  const others = (await caches.keys()).filter((name) => name.startsWith(PREFIX) && name !== CACHE);
  await Promise.all(others.slice(0, -1).map((name) => caches.delete(name)));
}

async function openPage(event: FetchEvent): Promise<Response> {
  const { request } = event;
  const answer = await fetch(request, { signal: AbortSignal.timeout(PATIENCE_MILLISECONDS) }).catch(() => undefined);
  if (answer !== undefined && !AWAY.has(answer.status)) {
    // It may be newer than this worker, which goes on for as long as any page is open. What was last read without a
    // connection is that of the last page, so that one has to open then: `src/connection/shelf.ts`.
    event.waitUntil(keepPage(answer.clone()).catch(() => undefined));
    return answer;
  }
  const kept = await caches.match(PAGE, { cacheName: CACHE, ignoreVary: true });
  return kept ?? answer ?? Response.error();
}

async function openFile(event: FetchEvent): Promise<Response> {
  const { request } = event;
  const kept = await caches.match(request, { ignoreVary: true });
  if (kept !== undefined) {
    return kept;
  }
  const answer = await fetch(request);
  if (answer.status === 200) {
    const copy = answer.clone();
    // Without room for it, the page has it all the same.
    event.waitUntil(
      caches
        .open(CACHE)
        .then((cache) => cache.put(request, copy))
        .catch(() => undefined),
    );
  }
  return answer;
}

self.addEventListener("install", (event) => {
  // Never `skipWaiting`: while the worker before still answers a page, Chrome may not finish the change, and that page
  // hangs once it is loaded again. This one takes its turn when no page is open.
  event.waitUntil(keepShell());
});

// A page says that it is there. What was kept may be gone: the browser needed the room, or somebody signed out and in
// again, and browsers bring the same worker back then without installing it.
self.addEventListener("message", (event) => {
  // SAFETY: only pages of the app reach their worker, and `src/worker.ts` is what writes to it.
  const { data } = event as { readonly data: Said };
  if (data === "push?") {
    event.ports[0]?.postMessage(true);
    return;
  }
  if (data === "other page") {
    event.waitUntil(keepShell().catch(() => undefined));
    return;
  }
  if (data !== "here") {
    // Those it could not keep are kept once they are asked for.
    event.waitUntil(keepParts(data.parts).catch(() => undefined));
    return;
  }
  event.waitUntil(
    caches
      .match(PAGE, { cacheName: CACHE, ignoreVary: true })
      .then((page) => (page === undefined ? keepShell() : undefined)),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(dropOld().then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin || NOT_APP.test(pathname)) {
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(openPage(event));
  } else if (pathname.startsWith("/assets/")) {
    event.respondWith(openFile(event));
  }
});

// It also shows what the server has for a person while they are not in the app: `docs/internals/services.md`.

/** As the server and the app call them. What they share must not become a file that this one would have to load. */
const MANY: typeof Many = "many";
const TRIAL: typeof Trial = "trial";

/** Browsers wait only so long for a notification before they show one of their own. */
const TOLD_PATIENCE_MILLISECONDS = 3000;

/** What a notification keeps for when it is pressed. */
interface Kept {
  readonly id: string;
  readonly path: string;
}
// SAFETY: only `show` makes any here.
const keptIn = ({ data }: Notification) => data as Kept;

/** What still holds of what was told; nothing if the server does not say, as nobody is signed in or it is away. */
async function toldNow(): Promise<ReadonlyArray<Told> | undefined> {
  const answer = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tag: "notifications.told" }),
    signal: AbortSignal.timeout(TOLD_PATIENCE_MILLISECONDS),
  });
  if (!answer.ok) {
    return undefined;
  }
  // SAFETY: the server that this worker is of answers with one line, as `rpc/serveRpcs.ts` writes it.
  const { exit } = JSON.parse(await answer.text()) as {
    readonly exit?: { readonly _tag: string; readonly value?: ReadonlyArray<Told> };
  };
  return exit?._tag === "Success" ? exit.value : undefined;
}

/**
 * Shows it, always: a browser that is sent something and shows nothing may be told no more. What is over by now, or was
 * shown before, comes without a sound, and what is over goes again at once.
 */
async function show(pushed: Pushed): Promise<void> {
  const { registration } = self;
  const told = pushed.tag === TRIAL ? undefined : await toldNow().catch(() => undefined);
  const now = told?.find(({ tag }) => tag === pushed.tag);
  const isOver = told !== undefined && now === undefined;
  // A later one of the same thread may have come before this one.
  const { id, title, body, path } = pushed.tag === MANY ? pushed : (now ?? pushed);
  const before = await registration.getNotifications({ tag: pushed.tag });
  const isSilent = isOver || pushed.isQuiet || before.some((one) => keptIn(one).id === id);
  const data: Kept = { id, path };
  const options: NotificationOptions & { readonly renotify: boolean } = {
    body,
    tag: pushed.tag,
    data,
    icon: "/icon-192.png",
    silent: isSilent,
    // One in the place of another says nothing otherwise. The types do not have it yet.
    renotify: !isSilent,
  };
  await registration.showNotification(title, options);
  const all = told === undefined ? [] : await registration.getNotifications();
  for (const one of all.filter(({ tag }) => tag !== TRIAL && told?.every((other) => other.tag !== tag))) {
    one.close();
  }
}

/** Goes to a path of the app, in a window that is open, or in a new one. */
async function goTo(path: string): Promise<void> {
  const windows = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter(
    // Where a person lets a program in, it goes nowhere else. A picture in a tab of its own is no app at all.
    ({ url }) => {
      const { pathname } = new URL(url);
      return pathname !== "/authorize" && !NOT_APP.test(pathname);
    },
  );
  const { pathname } = new URL(path, self.location.origin);
  const [open] = [
    windows.filter(({ url }) => new URL(url).pathname === pathname),
    windows.filter(({ focused }) => focused),
    windows.filter(({ visibilityState }) => visibilityState === "visible"),
    windows,
  ].flat();
  if (open === undefined) {
    await self.clients.openWindow(path);
    return;
  }
  // It goes there also where a browser does not let it come to the front.
  open.postMessage({ open: path }, { transfer: [] });
  await open.focus();
}

self.addEventListener("push", (event) => {
  // SAFETY: only this server has the key that the browser takes messages of.
  const pushed = event.data?.json() as Pushed | undefined;
  if (pushed !== undefined) {
    event.waitUntil(show(pushed));
  }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(goTo(keptIn(event.notification).path));
});
