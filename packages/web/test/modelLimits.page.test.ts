import { allHere, openApp } from "./app.ts";
import { MODEL } from "./conversations.ts";
import { coding } from "./runningPlugin.ts";

import { ModelId } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import type { HeardLimit } from "@loft/plugin-usage/LimitRpcs";
import { UsageRpcs } from "@loft/plugin-usage/UsageRpcs";
import { beforeAll, expect, it } from "vite-plus/test";

// How much is left of what a provider allows, beside the models that it is for.

const HOUR = 3_600_000;
const model = (name: string): Model => ({
  ...MODEL,
  id: ModelId.make(`house/${name.toLowerCase()}`),
  name,
  vendor: "House",
  provider: "house",
});
const limit = (used: number | null, more: Partial<HeardLimit> = {}): HeardLimit => ({
  pool: null,
  models: null,
  window: 5 * HOUR,
  used,
  until: Date.now() + HOUR,
  isReached: false,
  heardAt: Date.now(),
  ...more,
});

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (server) => {
    server.answer("providers.models", () => [MODEL, model("Sonar"), model("Beacon"), model("Foghorn")]);
    server.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("usage"), name: "Usage" }]]);
    server.answerFor("usage", UsageRpcs, {
      limits: () => ({
        heard: [
          {
            provider: "house",
            accounts: [
              {
                account: null,
                problems: [],
                limits: [
                  limit(0.4),
                  limit(0.92, { pool: "Sonar", models: ["sonar"] }),
                  // Its window has begun anew since.
                  limit(0.99, { pool: "Beacon", models: ["beacon"], until: Date.now() - HOUR }),
                ],
              },
            ],
          },
        ],
        asked: ["house"],
      }),
      askLimits: () => undefined,
    });
  });
  await app.open("tides");
});

const ring = (row: string) => document.querySelector(`nav[aria-label=Pages] ${row} [aria-label*='house: 92% used']`);

it("shows the quota on Show more while folded, then only on Usage", async () => {
  await app.until("the folded ring", () => ring("button") !== null);
  document.querySelector<HTMLElement>("nav[aria-label=Pages] button")?.click();
  await app.until("the usage ring", () => ring("a[href*=usage]") !== null);
  expect(ring("button")).toBeNull();
});

const rows = () => allHere("[role=option]").map(({ textContent }) => textContent);
it("has a sign beside a model whose limit is nearly used, and beside no other", async () => {
  await app.press("Model: Echo, permission level Standard");
  await app.press("House");
  await app.until("the sign", () => rows().some((row) => row.includes("used")));
  expect(rows().filter((row) => row.includes("used"))).toEqual([expect.stringMatching(/Sonar.*92% used$/)]);
});

it("has no program started for that", () => {
  const asked = app.server.heard().flatMap(({ tag, payload }) => (tag === "usage/askLimits" ? [payload] : []));
  expect(asked).toEqual([{ occasion: "models" }]);
});
