import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { expect, it } from "vite-plus/test";

const placeField = () => document.querySelector<HTMLInputElement>('[role=dialog] input[name="place"]');
/** In the dialog that lies over the settings, which are one too. */
const buttonOnTop = (name: string) =>
  [...([...document.querySelectorAll("[role=dialog]")].at(-1)?.querySelectorAll("button") ?? [])].find(
    (one) => one.textContent === name && !one.disabled,
  );

it("says what a plugin takes the place of, and goes back to that", async () => {
  const swapped = { ...coding, name: "My coding", version: "2.0.0", inPlaceOf: "Coding" };
  const app = await openApp(["garden"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
    server.answer("plugins.find", ({ source }) => ({
      hash: "a build",
      manifest: { id: coding.id, name: "My coding", description: "", version: "2.0.0", contract: 0, needs: [] },
      source,
      changes: null,
      page: null,
      signer: { _tag: "Publisher", name: "Mira", fingerprint: "SHA256:tides" },
    }));
    server.answer("plugins.take", () => undefined);
    server.answer("plugins.data", () => {
      const none = { tables: 0, size: 0, items: 0, threads: 0, agents: 0, choices: 0, environments: [] };
      return { ...none, tables: 3 };
    });
    server.answer("plugins.remove", () => undefined);
  });
  /** Anywhere, as dialogs lie over the page. */
  const says = (text: string) => app.until(`“${text}”`, () => document.body.textContent.includes(text));
  const pressOnTop = async (name: string) => {
    await app.until(`${name} to be pressed`, () => buttonOnTop(name) !== undefined);
    buttonOnTop(name)?.click();
  };
  await app.open("garden");
  window.history.pushState(null, "", "/threads/garden?settings=plugins");
  await app.press("Add to Plugins");
  await app.until("the field", () => placeField() !== null);
  const place = placeField();
  if (place !== null) {
    place.value = "mira/coding";
    place.form?.requestSubmit();
  }
  await says("Replace Coding, which comes with Loft, with “My coding” 2.0.0?");
  await pressOnTop("Add and run");
  await app.until("it to be taken", () => app.server.asked("plugins.take").length === 1);

  app.server.tell("plugins.watch", [[swapped]]);
  await app.press("More for My coding");
  await app.press("Back to the built-in one…");
  await says("Go back to the Coding that came with Loft?");
  // The one that comes back goes on with it.
  expect(document.body.textContent).not.toContain("Delete its data");
  await pressOnTop("Go back");
  await app.until("it to be gone", () => app.server.asked("plugins.remove").length === 1);
  expect(app.server.asked("plugins.remove")).toEqual([{ id: coding.id }]);
});
