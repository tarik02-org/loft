import { openApp } from "./app.ts";
import { MODEL } from "./conversations.ts";
import { coding } from "./runningPlugin.ts";

import { PluginTopic } from "@loft/domain/Change";
import { ModelId } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import { stays } from "@loft/domain/testing/waiting";
import type { HeardLimit, ProviderLimits } from "@loft/plugin-usage/LimitRpcs";
import { UsageRpcs } from "@loft/plugin-usage/UsageRpcs";
import * as Effect from "effect/Effect";
import { beforeAll, expect, it } from "vite-plus/test";

// Limits of which nobody knows how much is used are in one row at the end, which is closed until somebody opens it.

const HOUR = 3_600_000;
const LIMITS = PluginTopic.make("usage/limits");
const modelOf = (provider: string): Model => ({ ...MODEL, id: ModelId.make(`${provider}/one`), name: "One", provider });
const limit = (used: number | null, pool: string | null = null): HeardLimit => ({
  pool,
  models: null,
  window: 5 * HOUR,
  used,
  until: Date.now() + HOUR,
  isReached: false,
  heardAt: Date.now(),
});
const account = (key: string) => ({ key, masked: `${key}••••` });
const alone = (provider: string, ...limits: ReadonlyArray<HeardLimit>): ProviderLimits => ({
  provider,
  accounts: [{ account: null, limits, problems: [] }],
});

let heard: ReadonlyArray<ProviderLimits> = [alone("boat", limit(0.4), limit(null, "Sonar"))];
let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"], (server) => {
    server.answer("providers.models", () => [MODEL, modelOf("boat"), modelOf("raft")]);
    server.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("usage"), name: "Usage" }]]);
    server.answerFor("usage", UsageRpcs, {
      limits: () => ({ heard, asked: ["boat", "raft"] }),
      askLimits: () => undefined,
      days: () => [],
    });
  });
  window.history.pushState(null, "", "/?settings=usage");
  await app.until("the limits", () => section() !== null);
});

const section = () => document.querySelector("section[aria-label=Limits]");
/** The rows, by what they begin with. */
const rows = () => [...(section()?.querySelectorAll("h3") ?? [])].map(({ textContent }) => textContent);
const meters = () =>
  [...(section()?.querySelectorAll("[role=meter]") ?? [])].map((one) => one.getAttribute("aria-label"));
const inUnknown = () => [...(section()?.querySelectorAll("li") ?? [])].map(({ textContent }) => textContent);
const row = () => [...(section()?.querySelectorAll("button") ?? [])].find((one) => one.textContent === "Unknown");
const count = () => row()?.closest("[data-find]")?.textContent;

const timesAsked = (what: string) => app.server.heard().filter(({ tag }) => tag === `usage/${what}`).length;

it("has what is not known in a closed row at the end, with how much that is", async () => {
  await app.until("the row", () => row() !== undefined);
  expect(rows()).toEqual(["boat", "Unknown"]);
  expect(meters()).toEqual(["5 hours"]);
  expect(row()?.getAttribute("aria-expanded")).toBe("false");
  expect([count(), inUnknown()]).toEqual(["Unknown2", []]);
  await app.press("Unknown");
  await app.until("what is in it", () => inUnknown().length > 0);
  expect(inUnknown()).toEqual(["boat5 hours, Sonar", "raft"]);
  await app.press("Unknown");
  await app.until("it to be closed", () => inUnknown().length === 0);
});

const isAsBefore = (now: ReadonlyArray<string>) => now.join() === "boat,Unknown";
it("moves up what has become known, once the answer is there and not before", async () => {
  app.server.withhold("usage/askLimits");
  const before = timesAsked("askLimits");
  await app.press("Check");
  await app.until("the question", () => timesAsked("askLimits") > before);
  const read = timesAsked("limits");
  heard = [alone("boat", limit(0.4), limit(0.7, "Sonar")), alone("raft", limit(0.1))];
  app.server.tell("changes.watch", [[LIMITS]]);
  await app.until("the limits to be read", () => timesAsked("limits") > read);
  expect(await Effect.runPromise(Effect.sync(rows).pipe(stays(isAsBefore)))).toEqual(["boat", "Unknown"]);

  app.server.giveNow("usage/askLimits");
  await app.until("all of it above", () => row() === undefined);
  expect(rows()).toEqual(["boat", "raft"]);
  expect(meters()).toEqual(["5 hours", "5 hours, Sonar", "5 hours"]);
});

it("has nothing but the closed row where nothing is known", async () => {
  heard = [];
  app.server.tell("changes.watch", [[LIMITS]]);
  await app.until("the row", () => row() !== undefined);
  expect(rows()).toEqual(["Unknown"]);
  expect([count(), row()?.getAttribute("aria-expanded")]).toEqual(["Unknown2", "false"]);
});

it("says beside an account why it could not be asked, also where nothing is known of it", async () => {
  const known = { account: account("jo"), limits: [limit(0.4)], problems: ["Sign in to jo again."] };
  heard = [
    {
      provider: "boat",
      accounts: [known, { account: account("ta"), limits: [limit(null)], problems: ["Sign in to ta again."] }],
    },
  ];
  app.server.tell("changes.watch", [[LIMITS]]);
  await app.until("the reason", () => section()?.textContent.includes("Sign in to jo again.") === true);
  expect(inUnknown()).toEqual([]);
  await app.press("Unknown");
  await app.until("what is in it", () => inUnknown().length > 0);
  expect(inUnknown()).toEqual(["boatta••••Sign in to ta again.", "raft"]);
});

it("has the age of what is old beside the account that it is of, and not beside the others", async () => {
  heard = [
    {
      provider: "boat",
      accounts: [
        { account: account("jo"), limits: [{ ...limit(0.4), heardAt: Date.now() - 26 * HOUR }], problems: [] },
        { account: account("ta"), limits: [limit(0.5)], problems: [] },
      ],
    },
  ];
  app.server.tell("changes.watch", [[LIMITS]]);
  await app.until("the age", () => section()?.textContent.includes("As of") === true);
  expect(section()?.textContent).toMatch(/^LimitsCheckboatjo••••As of 1d ago5 hours.*ta••••5 hours/);
});

it("asks for all of it anew only where somebody presses", () => {
  const asked = app.server.heard().flatMap(({ tag, payload }) => (tag === "usage/askLimits" ? [payload] : []));
  // One that was withheld is heard once more as it is answered.
  expect(asked).toEqual([{ occasion: "page" }, { occasion: "check" }, { occasion: "check" }]);
});
