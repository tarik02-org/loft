import type { PluginInfo } from "@loft/domain/Plugin";
import { PLUGINS, updatableId } from "@loft/domain/Updatable";
import type { FoundPlugin } from "@loft/domain/PluginBuild";
import type { PluginSigner } from "@loft/domain/PluginSigner";
import { expect, it } from "vite-plus/test";

import { openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

const MIRA: PluginSigner = { _tag: "Publisher", name: "Mira", fingerprint: "SHA256:mira" };
const STRANGER: PluginSigner = { ...MIRA, name: null, fingerprint: "SHA256:stranger" };
let signer: PluginSigner | null = null;
const app = await openApp(["garden"], (server) => {
  server.answer("plugins.watch", () => [[coding]]);
  server.answer("plugins.find", ({ source }): FoundPlugin => ({
    hash: "a build",
    manifest: { id: coding.id, name: "Tides", description: "", version: "2.0.0", contract: 0, needs: [] },
    source,
    changes: null,
    page: null,
    signer,
  }));
  server.answer("plugins.take", () => undefined);
  server.answer("plugins.distrust", () => undefined);
});

const onTop = () => [...document.querySelectorAll("[role=dialog]")].at(-1);
const buttonOnTop = (name: string) =>
  [...(onTop()?.querySelectorAll("button") ?? [])].find((one) => one.textContent === name);
const says = (text: string) => app.until(`“${text}”`, () => document.body.textContent.includes(text));
const press = async (name: string) => {
  await app.until(`${name} to be pressed`, () => buttonOnTop(name)?.disabled === false);
  buttonOnTop(name)?.click();
};
const field = () => onTop()?.querySelector<HTMLInputElement>('input[name="place"]');
/** Has the plugins be these, and opens what is at `mira/tides` to be added. */
const look = async (by: PluginSigner | null, ...there: ReadonlyArray<PluginInfo>) => {
  // One that is still on its way out would be the one that opens.
  await app.until("no other dialog", () => document.querySelectorAll("[role=dialog]").length < 2);
  signer = by;
  app.server.tell("plugins.watch", [there]);
  window.history.pushState(null, "", "/threads/garden?settings=plugins");
  await app.press("Add to Plugins");
  await app.until("the field", () => field() !== null && field() !== undefined);
  const place = field();
  if (place) {
    place.value = "mira/tides";
    place.form?.requestSubmit();
  }
};

it("warns of a plugin that nobody has signed, and of what it takes the place of", async () => {
  await app.open("garden");
  await look(null, { ...coding, name: "Tides", version: "1.0.0", signer: MIRA });
  await says("Replace 1.0.0 with an unsigned “Tides” 2.0.0?");
  expect(onTop()?.textContent).toContain("This plugin isn't signed");
  expect(onTop()?.textContent).toContain("It may not be from Mira, who signed 1.0.0.");
  await press("Replace with unsigned");
  await app.until("it to be taken", () => app.server.asked("plugins.take").length === 1);
  expect(app.server.asked("plugins.take").at(-1)).toEqual({ build: "a build" });
});

it("shows the whole of a new key, and has the person say whose it is", async () => {
  await look(STRANGER, coding);
  await says("SHA256:stranger");
  expect(onTop()?.querySelector<HTMLInputElement>('input[name="publisher"]')?.value).toBe("mira");
  expect(onTop()?.textContent).toContain("It isn't from Loft.");
  await press("Trust and add");
  await app.until("it to be taken", () => app.server.asked("plugins.take").length === 2);
  expect(app.server.asked("plugins.take").at(-1)).toEqual({ build: "a build", publisher: "mira" });
});

it("marks what is not signed, lists whom the person trusts, and trusts them no more", async () => {
  window.history.pushState(null, "", "/threads/garden?settings=plugins");
  app.server.tell("plugins.watch", [[{ ...coding, version: "1.0.0", signer: null }]]);
  await says("Not signed");
  expect(document.body.textContent).not.toContain("Publishers");
  app.server.tell("plugins.watch", [[{ ...coding, version: "1.0.0", signer: MIRA }]]);
  await says("Publishers");
  expect(document.body.textContent).toContain("signed by Mira");
  expect(document.body.textContent).not.toContain("Not signed");
  await app.press("More for Mira");
  await app.press("Remove…");
  await says("no longer updates automatically");
  await press("Remove");
  await app.until("no trust", () => app.server.asked("plugins.distrust").length === 1);
  expect(app.server.asked("plugins.distrust")).toEqual([{ fingerprint: "SHA256:mira" }]);
});

it("updates one of somebody trusted as from the list of updates, and says in its row what that waits for", async () => {
  const id = updatableId(PLUGINS, coding.id);
  const thing = {
    id,
    kind: PLUGINS,
    name: "Tides",
    at: null,
    version: "1.0.0",
    newer: "1.1.0",
    place: null,
    way: { _tag: "Press" },
    problem: null,
  } as const;
  let isAsked = false;
  app.server.answer("updates.list", () => ({
    kinds: [],
    things: [{ ...thing, doing: isAsked ? { _tag: "Waiting", agents: 1 } : null }],
  }));
  app.server.answer("updates.start", () => {
    isAsked = true;
  });
  const newer = { build: "the next", version: "1.1.0", changes: null, page: null, signer: MIRA };
  window.history.pushState(null, "", "/threads/garden?settings=plugins");
  app.server.tell("plugins.watch", [[{ ...coding, name: "Tides", version: "1.0.0", signer: MIRA, newer }]]);
  await app.press("Update to 1.1.0");
  await says("Update “Tides” to 1.1.0?");
  await press("Update");
  await says("Waits for 1 agent to finish");
  expect(app.server.asked("updates.start")).toEqual([{ id, isNow: false }]);
  await app.press("Update now: Tides");
  await app.until("the press", () => app.server.asked("updates.start").length === 2);
  expect(app.server.asked("updates.start").at(-1)).toEqual({ id, isNow: true });
});
