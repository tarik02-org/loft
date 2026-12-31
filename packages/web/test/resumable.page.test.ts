import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";
import { afterEach, beforeEach, vi } from "vite-plus/test";

import { forgetSent, resumable } from "../src/connection/sending.ts";

// The library has another half for Node, and none of what is tested here is in that.
vi.mock("tus-js-client", () => vi.importActual("tus-js-client/lib.es5/browser/index.js"));

const MB = 1024 * 1024;
const PATH = "/api/uploads";

/** What the server has, by address. */
const kept = new Map<string, { readonly size: number; at: number }>();
/** What was asked: `PATCH 16777216`. */
const asked: Array<string> = [];
/** What comes instead of an answer to a request: nothing, or the status of a proxy. */
let instead: (request: string) => "lost" | number | undefined = () => undefined;

/** As much of the browser's as the library asks for, with a server behind it that speaks tus. */
class Request {
  readonly upload: { onprogress?: (event: object) => void } = {};
  onload?: () => void;
  onerror?: (error: Error) => void;
  #isStopped = false;
  status = 0;
  responseText = "";
  #method = "";
  #address = "";
  readonly #headers = new Map<string, string>();
  #answer: Readonly<Record<string, string>> = {};
  open(method: string, address: string) {
    this.#method = method;
    this.#address = address;
  }
  setRequestHeader(name: string, value: string) {
    this.#headers.set(name, value);
  }
  getResponseHeader(name: string) {
    return this.#answer[name] ?? null;
  }
  abort() {
    this.#isStopped = true;
  }
  send(body: Blob | null) {
    const request = [this.#method, this.#headers.get("Upload-Offset")].join(" ").trim();
    asked.push(request);
    const trouble = instead(request);
    // The answer comes later, as in a browser.
    Effect.runFork(
      Effect.andThen(
        Effect.yieldNow,
        Effect.sync(() => {
          this.#answerWith(trouble, body?.size ?? 0);
        }),
      ),
    );
  }
  #answerWith(trouble: ReturnType<typeof instead>, sent: number) {
    if (this.#isStopped) {
      return;
    }
    if (trouble === "lost") {
      this.onerror?.(new Error("lost"));
      return;
    }
    if (trouble === undefined) {
      this.#serve(sent);
    } else {
      this.status = trouble;
    }
    this.onload?.();
  }
  #serve(sent: number) {
    const says = (status: number, more: Readonly<Record<string, string>> = {}) => {
      this.status = status;
      this.#answer = { "Tus-Resumable": "1.0.0", ...more };
    };
    if (this.#method === "POST") {
      const address = `${PATH}/${kept.size + 1}`;
      kept.set(new URL(address, this.#address).href, { size: Number(this.#headers.get("Upload-Length")), at: sent });
      says(201, { Location: address, "Upload-Offset": String(sent) });
      return;
    }
    const file = kept.get(this.#address);
    if (file === undefined) {
      says(404);
      return;
    }
    if (this.#method === "DELETE") {
      kept.delete(this.#address);
      says(204);
      return;
    }
    file.at += sent;
    says(this.#method === "HEAD" ? 200 : 204, { "Upload-Offset": String(file.at), "Upload-Length": String(file.size) });
  }
}

/** Those of a browser, of which each name is had once. */
const makeLocks = () => {
  const held = new Set<string>();
  return {
    request: (name: string, _how: object, use: (lock: object | null) => Promise<unknown> | undefined) => {
      if (held.has(name)) {
        return use(null);
      }
      held.add(name);
      return use({ name })?.finally(() => held.delete(name));
    },
  };
};

beforeEach(() => {
  vi.stubGlobal("XMLHttpRequest", Request);
  Object.defineProperty(navigator, "locks", { value: makeLocks(), configurable: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  kept.clear();
  asked.length = 0;
  instead = () => undefined;
  forgetSent();
});

const fileOf = (size: number, name = "tides.bin") => new File([new Uint8Array(size)], name, { lastModified: 1 });
/** One try, as the page has it: another one of the same page goes on with `send`. */
const opened = (file: File) =>
  Effect.map(resumable(PATH, file), ({ send, forget }) => ({
    forget,
    send: send(() => undefined).pipe(Effect.catchTag("ConnectionLost", () => Effect.succeed("lost" as const))),
  }));

it.effect("sends a small file in one request, and a large one in pieces", () =>
  Effect.gen(function* () {
    const progress: Array<number> = [];
    const small = yield* resumable(PATH, fileOf(100));
    expect(yield* small.send((sent) => progress.push(sent))).toEqual({ _tag: "Kept", id: "1" });
    expect(progress.at(-1)).toBe(1);
    expect(asked.splice(0)).toEqual(["POST"]);
    yield* (yield* opened(fileOf(40 * MB, "large.bin"))).send;
    expect(asked).toEqual(["POST", "PATCH 0", `PATCH ${16 * MB}`, `PATCH ${32 * MB}`]);
  }).pipe(Effect.scoped),
);

it.effect("goes on where it was, and does not take a proxy without a server for a file that is gone", () =>
  Effect.gen(function* () {
    const { send } = yield* opened(fileOf(20 * MB));
    instead = (request) => (request === `PATCH ${16 * MB}` ? "lost" : undefined);
    expect(yield* send).toBe("lost");
    for (const status of [502, 404]) {
      instead = () => status;
      expect(yield* send).toBe("lost");
    }
    instead = () => undefined;
    expect(yield* send).toEqual({ _tag: "Kept", id: "1" });
    expect(asked).toEqual(["POST", "PATCH 0", `PATCH ${16 * MB}`, "HEAD", "HEAD", "HEAD", `PATCH ${16 * MB}`]);
  }).pipe(Effect.scoped),
);

it.effect("goes on after a reload once it has the file again, but not with one that is on its way already", () =>
  Effect.gen(function* () {
    instead = (request) => (request === `PATCH ${16 * MB}` ? "lost" : undefined);
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* (yield* opened(fileOf(20 * MB))).send;
        asked.length = 0;
        yield* (yield* opened(fileOf(20 * MB))).send;
        expect(asked.splice(0)[0]).toBe("POST");
      }),
    );
    instead = () => undefined;
    const again = yield* opened(fileOf(20 * MB));
    expect(yield* again.send).toEqual({ _tag: "Kept", id: "1" });
    expect(asked.splice(0)).toEqual(["HEAD", `PATCH ${16 * MB}`]);
  }).pipe(Effect.scoped),
);

it.effect("says what the server refuses, and has it forget a file", () =>
  Effect.gen(function* () {
    instead = () => 413;
    const { send, forget } = yield* opened(fileOf(20 * MB));
    expect(yield* send).toMatchObject({ _tag: "Refused", status: 413 });
    instead = (request) => (request === "PATCH 0" ? "lost" : undefined);
    yield* send;
    expect(kept.size).toBe(1);
    yield* forget;
    expect(kept.size).toBe(0);
  }).pipe(Effect.scoped),
);
