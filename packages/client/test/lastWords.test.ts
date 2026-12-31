import type { ViewValue } from "@loft/domain/View";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { afterAll, beforeAll, expect, it, vi } from "@effect/vitest";

import { fitsOutliving } from "#/connection/outliving.ts";
import { runIn } from "#/connection/place.ts";
import { loftFor } from "#/connection/rpc.ts";
import { placeOf } from "#/testing/place.ts";

interface Asked {
  readonly path: string;
  readonly outlives: boolean | undefined;
  /** What was sent, as text. */
  readonly body: string;
  readonly answer: (text?: string) => void;
}
/** What the page asked by plain HTTP, but for who is signed in. A test answers it. */
const asked: Array<Asked> = [];

beforeAll(() => {
  runIn(placeOf());
  vi.stubGlobal("fetch", (address: URL, { keepalive, body }: RequestInit) => {
    const { pathname } = new URL(address);
    if (pathname === "/api/auth") {
      return Promise.resolve(Response.json({ state: "signedOut", passkeys: false }));
    }
    return new Promise<Response>((resolve) => {
      asked.push({
        path: pathname,
        outlives: keepalive,
        body: body instanceof Uint8Array ? new TextDecoder().decode(body) : typeof body === "string" ? body : "",
        answer: (text = "") => {
          const response = new Response(text, { status: 200 });
          // The `fetch` of a native app has none: only a page can read an answer while it comes.
          Object.defineProperty(response, "body", { value: undefined });
          resolve(response);
        },
      });
    });
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

/** Saves something of this many letters as the page goes. */
const saveLast = (letters: number) => {
  const values: ReadonlyArray<ViewValue> = [{ tab: "", key: "draft/one", value: "x".repeat(letters) }];
  const saved = { owner: null, page: "page", values };
  Effect.runFork(Effect.ignoreCause(loftFor(saved)["views.save"](saved)));
};

it("sends the last words at once, by a request that goes on when the page is gone", () => {
  saveLast(10);
  expect(asked).toMatchObject([{ path: expect.stringMatching(/^\/api\/rpc\/?$/), outlives: true }]);
  asked.splice(0).forEach(({ answer }) => {
    answer();
  });
});

it.live("hears that they have arrived, also where no answer can be read while it comes", () =>
  Effect.gen(function* () {
    const saved = { owner: null, page: "page", values: [{ tab: "", key: "draft/one", value: "1" }] };
    const saving = yield* Effect.forkChild(loftFor(saved)["views.save"](saved));
    const [{ body, answer }] = yield* Effect.sync(() => asked.splice(0)).pipe(
      waitUntil("the request", (all): all is [Asked] => all.length === 1),
    );
    const { id } = JSON.parse(body);
    const value = { at: 1, otherwise: [] };
    answer(`${JSON.stringify({ _tag: "Exit", requestId: id, exit: { _tag: "Success", value } })}\n`);
    expect(yield* Fiber.join(saving)).toEqual(value);
  }),
);

it.live("counts all of these together, as browsers do, who refuse what is too much", () =>
  Effect.gen(function* () {
    saveLast(40_000);
    expect(asked).toHaveLength(1);
    expect(fitsOutliving("x".repeat(40_000))).toBe(false);
    expect(fitsOutliving("x".repeat(10_000))).toBe(true);
    saveLast(40_000);
    expect(asked).toHaveLength(1);
    asked.splice(0).forEach(({ answer }) => {
      answer();
    });
    yield* Effect.sync(() => fitsOutliving("x".repeat(40_000))).pipe(waitUntil("room for more", (fits) => fits));
    saveLast(40_000);
    expect(asked).toHaveLength(1);
  }),
);
