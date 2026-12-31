import { expect, layer } from "@effect/vitest";
import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CraftId } from "../src/contract/CraftId.ts";
import { CraftPages } from "../src/contract/CraftPages.ts";
import { CraftStore } from "../src/server/CraftStore.ts";
import { CraftStoreTest } from "../src/server/CraftStoreTest.ts";
import { CraftPagesLive } from "../src/server/pages.ts";

const projectId = ProjectId.make("harbor");
const file = { place: null, path: "/workspace/tides.html" };

layer(Layer.provideMerge(CraftPagesLive, CraftStoreTest))("crafts for who is not in Loft", (it) => {
  it.effect("are what was shown last, whole, with a policy that lets nothing in or out", () =>
    Effect.gen(function* () {
      const store = yield* CraftStore;
      const pages = yield* CraftPages;
      yield* store.keep({ projectId, file, title: "Tides", page: "<h1>one</h1>" });
      yield* store.keep({ projectId, file, title: "Tides", page: "<h1>two</h1>" });
      const [craft] = yield* pages.ofProject(projectId);
      const { id } = yield* Effect.fromNullishOr(craft);
      expect(yield* pages.get(id)).toEqual({ id, projectId, title: "Tides", path: file.path });
      const { html, policy } = yield* Effect.flatMap(pages.page(id), Effect.fromNullishOr);
      expect(html.endsWith("<h1>two</h1>")).toBe(true);
      // On a phone it is as wide as that, and it is light or dark as the visitor has it.
      expect(html).toContain(`<meta name="viewport" content="width=device-width">`);
      expect(html).toContain("@media (prefers-color-scheme: dark)");
      const said = policy.split("; ");
      expect(said).toContain("default-src 'none'");
      expect(said).toContain("frame-ancestors 'none'");
      expect(said.find((one) => one.startsWith("sandbox"))).not.toContain("allow-same-origin");
      expect(policy).not.toMatch(/https?:|\*/);
    }),
  );

  it.effect("are nothing where there is none", () =>
    Effect.gen(function* () {
      const pages = yield* CraftPages;
      const id = CraftId.make(crypto.randomUUID());
      expect([yield* pages.get(id), yield* pages.page(id)]).toEqual([undefined, undefined]);
    }),
  );
});
