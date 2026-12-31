import { afterEach, expect, it, vi } from "vite-plus/test";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

const ORIGIN = "https://loft.test";
const FILE = "/assets/index-2.js";
const pageOf = (version: number) => `<script src="/assets/index-${version}.js"></script>`;
const PAGE = pageOf(2);
const pathOf = (asked: string | { readonly url: string }) =>
  new URL(typeof asked === "string" ? asked : asked.url, ORIGIN).pathname;

interface Asked {
  readonly url: string;
  readonly method: string;
  readonly mode: string;
}
const request = (path: string, more: Partial<Asked> = {}): Asked => ({
  url: new URL(path, ORIGIN).href,
  method: "GET",
  mode: "cors",
  ...more,
});
const PAGE_ASKED = request("/threads/42", { mode: "navigate" });

const found = (files: ReadonlyMap<string, string> | undefined, asked: string | Asked) => {
  const text = files?.get(pathOf(asked));
  return text === undefined ? undefined : new Response(text);
};

/** The worker of version two in as much of a browser as it meets, with what is kept there by then, by its texts. */
async function begin(
  before: Readonly<Record<string, Readonly<Record<string, string>>>> = {},
  windows: ReadonlyArray<{ readonly path: string; readonly visibilityState: "visible" | "hidden" }> = [],
) {
  const listeners = new Map<string, (event: unknown) => void>();
  const stores = new Map(Object.entries(before).map(([name, files]) => [name, new Map(Object.entries(files))]));
  const did = {
    fetched: Array<string>(),
    takesOver: false,
    claims: false,
    /** The windows that were told to go somewhere, and those that were opened. */
    told: Array<string>(),
    opened: Array<string>(),
  };
  const browser = {
    /** How the server answers. */
    answer: (path: string): Promise<Response> => Promise.resolve(new Response(path === "/" ? PAGE : `new ${path}`)),
  };
  const go = (asked: string | Asked, { signal }: { readonly signal?: AbortSignal } = {}) => {
    did.fetched.push(pathOf(asked));
    return signal?.aborted === true ? Promise.reject(new Error("Too long")) : browser.answer(pathOf(asked));
  };
  vi.stubGlobal("LOFT_SHELL", { version: "two" });
  vi.stubGlobal("fetch", go);
  vi.stubGlobal("caches", {
    keys: () => Promise.resolve([...stores.keys()]),
    delete: (name: string) => Promise.resolve(stores.delete(name)),
    match: (asked: string | Asked, { cacheName }: { readonly cacheName?: string } = {}) =>
      Promise.resolve(
        [...stores]
          .filter(([name]) => cacheName === undefined || name === cacheName)
          .map(([, files]) => found(files, asked))
          .find((one) => one !== undefined),
      ),
    open: (name: string) => {
      const files = stores.get(name) ?? new Map<string, string>();
      stores.set(name, files);
      const put = async (asked: string | Asked, answer: Response) => {
        files.set(pathOf(asked), await answer.text());
      };
      const add = async (path: string) => put(path, await go(path));
      return Promise.resolve({
        put,
        add,
        addAll: (paths: ReadonlyArray<string>) => Promise.all(paths.map(add)),
        match: (asked: string) => Promise.resolve(found(files, asked)),
      });
    },
  });
  vi.stubGlobal("self", {
    location: { origin: ORIGIN },
    addEventListener: listeners.set.bind(listeners),
    clients: {
      claim: () => {
        did.claims = true;
        return Promise.resolve();
      },
      matchAll: () =>
        Promise.resolve(
          windows.map(({ path, visibilityState }) => ({
            url: `${ORIGIN}${path}`,
            focused: false,
            visibilityState,
            postMessage: () => did.told.push(path),
            focus: () => Promise.resolve(),
          })),
        ),
      openWindow: (path: string) => Promise.resolve(did.opened.push(path)),
    },
    skipWaiting: () => {
      did.takesOver = true;
      return Promise.resolve();
    },
  });
  await import("../worker/sw.ts");

  /** Tells it of something, and answers once all that comes of it is done. */
  const tell = async (type: string, event: object = {}): Promise<Response | undefined> => {
    const work: Array<Promise<unknown>> = [];
    let answer: Promise<Response> | undefined;
    listeners.get(type)?.({
      ...event,
      waitUntil: (one: Promise<unknown>) => work.push(one),
      respondWith: (one: Promise<Response>) => {
        answer = one;
      },
    });
    const answered = await answer;
    await Promise.all(work);
    return answered;
  };
  return {
    browser,
    did,
    tell,
    /** What it answers itself; nothing for what goes past it. */
    ask: async (asked: Asked) => {
      const answer = await tell("fetch", { request: asked });
      return answer && { status: answer.status, text: await answer.text() };
    },
    kept: () => Object.fromEntries([...stores].map(([name, files]) => [name, Object.fromEntries(files)])),
  };
}

// Chrome may never finish a change of workers while the one before still answers a page, and that page then hangs as it
// is loaded again.
it("keeps what the app needs to open, and leaves the worker before it in charge while there are pages", async () => {
  const worker = await begin();
  await worker.tell("install");
  expect(worker.kept()).toEqual({ "loft-two": { [FILE]: `new ${FILE}`, "/": PAGE } });
  expect(worker.did.takesOver).toBe(false);
});

it("is not installed when something else than the app answers", async () => {
  const worker = await begin();
  worker.browser.answer = () => Promise.resolve(new Response("<h1>Sign in to the proxy</h1>"));
  await expect(worker.tell("install")).rejects.toThrow("no page of the app");
  expect(worker.kept()).toEqual({});
});

it("leaves the version before as it takes its turn, for tabs that still have it, and none that is older", async () => {
  const worker = await begin({ "loft-zero": {}, "loft-one": {}, "loft-two": {}, "of-others": {} });
  await worker.tell("activate");
  expect(Object.keys(worker.kept())).toEqual(["loft-one", "loft-two", "of-others"]);
  expect(worker.did.claims).toBe(true);
});

it("has the page from the server while that answers, whatever it says", async () => {
  const worker = await begin({ "loft-two": { "/": "kept" } });
  worker.browser.answer = () => Promise.resolve(new Response("newer"));
  expect(await worker.ask(PAGE_ASKED)).toEqual({ status: 200, text: "newer" });
  worker.browser.answer = () => Promise.resolve(new Response("it broke", { status: 500 }));
  expect(await worker.ask(PAGE_ASKED)).toEqual({ status: 500, text: "it broke" });
});

it("opens the page that it has kept without the server", async () => {
  const worker = await begin({ "loft-one": { "/": "older" }, "loft-two": { "/": "kept" } });
  worker.browser.answer = () => Promise.reject(new TypeError("Failed to fetch"));
  expect(await worker.ask(PAGE_ASKED)).toEqual({ status: 200, text: "kept" });
  worker.browser.answer = () => Promise.resolve(new Response("Bad gateway", { status: 502 }));
  expect(await worker.ask(PAGE_ASKED)).toEqual({ status: 200, text: "kept" });
});

// It stays in charge while any page is open, which on a phone may be for many updates.
it("opens the last page that the server gave without it, with its files, however many versions came since", async () => {
  const worker = await begin({ "loft-two": { "/": PAGE, [FILE]: "two" } });
  for (const version of [3, 4]) {
    worker.browser.answer = (path) =>
      Promise.resolve(new Response(path.startsWith("/assets/") ? `new ${path}` : pageOf(version)));
    await worker.ask(PAGE_ASKED);
  }
  worker.browser.answer = () => Promise.reject(new TypeError("Failed to fetch"));
  expect(await worker.ask(PAGE_ASKED)).toEqual({ status: 200, text: pageOf(4) });
  expect(await worker.ask(request("/assets/index-4.js"))).toEqual({ status: 200, text: "new /assets/index-4.js" });
});

it.each([
  ["that it did not get all of", pageOf(3)],
  ["that is not of the app", "<h1>Sign in to the proxy</h1>"],
])("keeps no page %s", async (_, page) => {
  const worker = await begin({ "loft-two": { "/": PAGE, [FILE]: "two" } });
  worker.browser.answer = (path) =>
    path.startsWith("/assets/")
      ? Promise.reject(new TypeError("Failed to fetch"))
      : Promise.resolve(new Response(page));
  expect(await worker.ask(PAGE_ASKED)).toEqual({ status: 200, text: page });
  worker.browser.answer = () => Promise.reject(new TypeError("Failed to fetch"));
  expect(await worker.ask(PAGE_ASKED)).toEqual({ status: 200, text: PAGE });
});

it("does not wait for a server that never answers", async () => {
  const worker = await begin({ "loft-two": { "/": "kept" } });
  const patience = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  expect(await worker.ask(PAGE_ASKED)).toEqual({ status: 200, text: "kept" });
  expect(patience).toHaveBeenCalledWith(5000);
});

it("says what the proxy says where it has kept no page", async () => {
  const worker = await begin();
  worker.browser.answer = () => Promise.resolve(new Response("Bad gateway", { status: 502 }));
  expect(await worker.ask(PAGE_ASKED)).toEqual({ status: 502, text: "Bad gateway" });
});

it("asks once for a file whose name has its hash, and keeps none that is not there", async () => {
  const worker = await begin({ "loft-one": { "/assets/old.js": "old" } });
  expect(await worker.ask(request("/assets/old.js"))).toEqual({ status: 200, text: "old" });
  expect(worker.did.fetched).toEqual([]);
  const part = request("/assets/part.js");
  expect(await worker.ask(part)).toEqual({ status: 200, text: "new /assets/part.js" });
  expect(await worker.ask(part)).toEqual({ status: 200, text: "new /assets/part.js" });
  expect(worker.did.fetched).toEqual(["/assets/part.js"]);
  worker.browser.answer = () => Promise.resolve(new Response("Not found", { status: 404 }));
  expect(await worker.ask(request("/assets/gone.js"))).toEqual({ status: 404, text: "Not found" });
  expect(worker.kept()["loft-two"]).toEqual({ "/assets/part.js": "new /assets/part.js" });
});

it.each([
  ["what the API answers", request("/api/auth")],
  ["a page of the API", request("/api/files/1", { mode: "navigate" })],
  ["the documentation", request("/docs", { mode: "navigate" })],
  ["a page of the documentation", request("/docs/guide/threads", { mode: "navigate" })],
  ["what is sent", request("/assets/part.js", { method: "POST" })],
  ["another site", request("https://elsewhere.test/assets/part.js")],
  ["a file without a hash", request("/icon.png")],
])("lets %s go past it", async (_, asked) => {
  const worker = await begin({ "loft-two": { "/": "kept", [new URL(asked.url).pathname]: "kept" } });
  expect(await worker.ask(asked)).toBeUndefined();
});

it("keeps the app again for a page that comes when it is gone, and only then", async () => {
  const worker = await begin();
  await worker.tell("message", { data: "here" });
  expect(worker.kept()).toEqual({ "loft-two": { [FILE]: `new ${FILE}`, "/": PAGE } });
  const { length } = worker.did.fetched;
  await worker.tell("message", { data: "here" });
  expect(worker.did.fetched).toHaveLength(length);
});

it("keeps the page anew once that is another one, with what it names", async () => {
  const worker = await begin();
  await worker.tell("message", { data: "here" });
  const other = `${PAGE}<link href="/assets/tides-1.js" data-in-place="tides">`;
  worker.browser.answer = (path) => Promise.resolve(new Response(path === "/" ? other : `new ${path}`));
  await worker.tell("message", { data: "other page" });
  expect(worker.kept()).toEqual({
    "loft-two": { [FILE]: `new ${FILE}`, "/assets/tides-1.js": "new /assets/tides-1.js", "/": other },
  });
});

it("keeps the parts that a page has loaded, but nothing else that it names", async () => {
  const worker = await begin({ "loft-two": { "/assets/a.js": "had" } });
  await worker.tell("message", { data: { parts: ["/assets/a.js", "/assets/b.js", "/api/auth"] } });
  expect(worker.kept()).toEqual({ "loft-two": { "/assets/a.js": "had", "/assets/b.js": "new /assets/b.js" } });
  // Without the server they are kept once they are asked for.
  worker.browser.answer = () => Promise.reject(new TypeError("Failed to fetch"));
  await expect(worker.tell("message", { data: { parts: ["/assets/c.js"] } })).resolves.toBeUndefined();
});

const pressed = (path: string) => ({ notification: { data: { id: "1", path }, close: () => undefined } });

it("leads from a notification to the app, and not to a picture or a page of help in front of it", async () => {
  const { did, tell } = await begin({}, [
    { path: "/api/attachments/7", visibilityState: "visible" },
    { path: "/docs/guide/threads", visibilityState: "visible" },
    { path: "/threads/1", visibilityState: "hidden" },
  ]);
  await tell("notificationclick", pressed("/threads/2"));
  expect([did.told, did.opened]).toEqual([["/threads/1"], []]);
});

it("opens the app from a notification where only a picture is open", async () => {
  const { did, tell } = await begin({}, [{ path: "/api/attachments/7", visibilityState: "visible" }]);
  await tell("notificationclick", pressed("/threads/2"));
  expect([did.told, did.opened]).toEqual([[], ["/threads/2"]]);
});
