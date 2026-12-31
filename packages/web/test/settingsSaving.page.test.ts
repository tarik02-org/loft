import { typeInto } from "./draw.ts";
import { openApp } from "./app.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { Provider } from "@loft/domain/Provider";
import type { OwnModel } from "@loft/domain/Provider";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

// The settings as a person has them before them: what they see and press, and what the server is asked for it.

const WORK: Zone = {
  id: ZoneId.make("00000000-0000-4000-8000-0000000000aa"),
  name: "Work",
  isUsual: true,
  settings: {},
};
const facts = {
  protocol: "anthropic-messages",
  window: 200_000,
  longestInput: null,
  longestAnswer: 8000,
  efforts: ["low"],
  takes: ["text", "image"],
  makes: ["text"],
  price: null,
} as const;
const nobody = {
  name: null,
  protocol: null,
  window: null,
  longestInput: null,
  longestAnswer: null,
  efforts: null,
  takes: null,
  makes: null,
  price: null,
};
const decodeProvider = Schema.decodeSync(Provider);
const gateway = (own: OwnModel): Provider =>
  decodeProvider({
    name: "gateway",
    baseUrl: "https://gateway.example",
    protocol: null,
    credential: null,
    ownsKey: false,
    headers: [],
    offersAll: true,
    variable: null,
    models: [
      {
        id: "opus",
        isTyped: false,
        isOffered: own.isOffered ?? true,
        usual: { name: "Opus", ...facts },
        from: nobody,
        own,
      },
    ],
  });

let said: OwnModel = {};
const app = await openApp(["Tidewatch"], (server) => {
  server.answer("zones.list", () => [WORK]);
  server.answer("zones.update", ({ name = WORK.name }) => ({ ...WORK, name }));
  server.answer("secrets.list", () => ({ stores: [], secrets: [] }));
  server.answer("providers.list", () => [gateway(said)]);
  server.answer("providers.saveModels", ({ models }) => {
    said = models[0]?.own ?? said;
    return gateway(said);
  });
});

const there = <Kind extends HTMLElement>(what: string, look: () => Kind | null | undefined): Promise<Kind> =>
  Effect.runPromise(
    Effect.sync(look).pipe(
      waitUntil(what, (found: Kind | null | undefined): found is Kind => found !== null && found !== undefined),
    ),
  );
const inSettings = (selector: string, name: string) =>
  [...document.querySelectorAll<HTMLElement>(`[role=dialog] :is(${selector})`)].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent) === name,
  );
const press = async (selector: string, name: string) => {
  const found = await there(name, () => inSettings(selector, name));
  flushSync(() => {
    found.click();
  });
};
const type = async (selector: string, text: string) => {
  const field = await there(selector, () => document.querySelector<HTMLInputElement>(selector));
  flushSync(() => {
    typeInto(field, text);
  });
  return field;
};
const send = (field: HTMLInputElement) => {
  flushSync(() => {
    field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
};

it("gives a zone the name that was written", async () => {
  window.history.pushState(null, "", "/?settings=zones");
  await app.press("More for Work");
  await app.press("Rename…");
  send(await type("input[name=name]", "Errands"));
  await app.until("the change of the zone", () => app.server.asked("zones.update").length > 0);
  expect(app.server.asked("zones.update")).toMatchObject([{ zoneId: WORK.id, name: "Errands" }]);
});

it("keeps a model hidden that was hidden while its details were open", async () => {
  window.history.pushState(null, "", "/?settings=models&row=gateway/opus");
  await press("button", "Change Opus");
  await press("[role=switch]", "Offer Opus");
  await app.until("the first change", () => said.isOffered === false);
  await app.until(
    "the switch as it is now",
    () => inSettings("[role=switch]", "Offer Opus")?.getAttribute("aria-checked") === "false",
  );
  send(await type("input[aria-label='Shown as']", "Opus of ours"));
  await app.until("the second change", () => said.name !== undefined);
  expect(said).toEqual({ isOffered: false, name: "Opus of ours" });
});

it("leads from the models of a provider to all providers by the page itself", async () => {
  window.history.pushState(null, "", "/?settings=models&row=gateway/opus");
  await there("the way back", () => inSettings("button", "All providers"));
  await press("a", "Models");
  await there("the list", () => inSettings("button", "Add to Providers"));
  expect(inSettings("button", "All providers")).toBeUndefined();
});

const INSTRUCTIONS = "[role=dialog] textarea[aria-label=Instructions]";
const written = () => document.querySelector<HTMLTextAreaElement>(INSTRUCTIONS);
const leaveInstructions = () => {
  flushSync(() => {
    written()?.focus();
    written()?.blur();
  });
};

it("keeps instructions in their field that could not be saved, and sends them again", async () => {
  let isAway = true;
  app.server.answer("settings.change", ({ instructions }) => {
    if (isAway) {
      throw new Error("The server is away");
    }
    return { instructions: instructions ?? "" };
  });
  window.history.pushState(null, "", "/?settings=general");
  await type(INSTRUCTIONS, "Water the garden at six.");
  leaveInstructions();
  await app.until("the first try", () => app.server.asked("settings.change").length === 1);
  await app.until("that it was not saved", () => document.body.textContent.includes("Not saved"));
  expect(written()?.value).toBe("Water the garden at six.");
  isAway = false;
  leaveInstructions();
  await app.until("the second try", () => app.server.asked("settings.change").length === 2);
  expect(app.server.asked("settings.change").at(-1)).toMatchObject({ instructions: "Water the garden at six." });
});
