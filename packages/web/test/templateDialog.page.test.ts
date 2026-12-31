import { openApp } from "./app.ts";

import { TemplateId, TemplateName, ProviderId } from "@loft/domain/Template";
import type { Template } from "@loft/domain/Template";
import { ALL_ZONES } from "@loft/domain/Zones";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { typeInto } from "./draw.ts";

const PROVIDER = ProviderId.make("folders");
const PINNED = `ghcr.io/kim/box:nightly-1@sha256:${"a".repeat(64)}`;
let template: Template = {
  id: TemplateId.make("box"),
  name: TemplateName.make("box"),
  zones: ALL_ZONES,
  provider: PROVIDER,
  image: "ghcr.io/kim/box:nightly-1",
  cpus: 2,
  memoryMb: 2048,
  setup: "",
  folders: ["~/work"],
  retention: {},
};

const app = await openApp(["harbor"], (server) => {
  server.answer("machines.templates", () => [template]);
  server.answer("machines.providers", () => [
    {
      id: PROVIDER,
      name: "Folders",
      can: { suspend: false, keepsDisk: true },
      gives: [],
      copies: "always",
      made: 0,
      problem: null,
      since: null,
    },
  ]);
  server.answer("machines.updateTemplate", ({ followsTag, templateId, ...said }) => {
    template = { ...said, id: templateId, ...(followsTag === true ? { image: PINNED, follows: "nightly" } : {}) };
    return template;
  });
});

const dialog = () => document.querySelector("[role=dialog]");
const press = (found: HTMLElement | null | undefined) => {
  flushSync(() => {
    found?.click();
  });
};
const inputOf = (name: string) => dialog()?.querySelector<HTMLInputElement>(`input[name="${name}"]`) ?? undefined;
const image = () => inputOf("image");
const follow = () => dialog()?.querySelector<HTMLElement>("label:has([role=switch])");
const openTemplate = async () => {
  await app.until("the template", () => document.querySelector('[data-setting="box"]') !== null);
  press(document.querySelector<HTMLElement>('[data-setting="box"] button'));
  await app.until("the dialog", () => image() !== undefined);
};
const save = async () => {
  press(dialog()?.querySelector<HTMLElement>("button[type=submit]"));
  await app.until("no dialog", () => dialog() === null);
  return app.server.asked("machines.updateTemplate").at(-1);
};

it("has a template follow the tag of its image, shows the build it has, and stays at that once it follows no more", async () => {
  window.history.pushState(null, "", "/environments");
  await openTemplate();
  const field = image();
  if (field === undefined) {
    throw new Error("There is no image");
  }
  flushSync(() => {
    typeInto(field, "ghcr.io/kim/box:nightly");
  });
  expect(dialog()?.textContent).toContain("Follow nightly");
  press(follow());
  expect(await save()).toMatchObject({ image: "ghcr.io/kim/box:nightly", followsTag: true });

  await app.until("the build", () => document.body.textContent.includes("Follows nightly"));
  expect(document.querySelector('[data-setting="box"]')?.textContent).toContain("ghcr.io/kim/box:nightly-1 ·");
  await openTemplate();
  expect(image()?.value).toBe("ghcr.io/kim/box:nightly");
  expect(dialog()?.textContent).toContain("Now nightly-1.");
  press(follow());
  const said = await save();
  expect(said).toMatchObject({ image: PINNED });
  expect(said).not.toHaveProperty("followsTag");
});

it("keeps how far agents may grow its sandboxes, and shows that again", async () => {
  await openTemplate();
  const memory = inputOf("most-memory");
  if (memory === undefined) {
    throw new Error("There is no field for it");
  }
  flushSync(() => {
    typeInto(memory, "8");
  });
  expect(await save()).toMatchObject({ memoryMb: 2048, growsTo: { memoryMb: 8192 } });
  await openTemplate();
  expect([inputOf("most-cpus")?.value, inputOf("most-memory")?.value]).toEqual(["", "8"]);
});
