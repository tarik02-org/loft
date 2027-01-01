import { typeInto } from "./draw.ts";
import { openApp } from "./app.ts";

import { Rejected } from "@loft/domain/error";
import { OfferId } from "@loft/domain/Skill";
import { expect, it } from "vite-plus/test";
import { flushSync } from "react-dom";

const FOLDERS = {
  main: ["", "skills", "skills/office", "skills/office/pdf"],
  dev: ["", "skills", "skills/office"],
  small: ["", "docs"],
};
const PRIVATE = "https://git.example/private";
const WHY = "The repository is private or does not exist. Choose a credential that can read it.";

const dialog = () =>
  [...document.querySelectorAll<HTMLElement>("[role=dialog]")].find((one) => one.textContent.includes("Add skills"));
const field = (label: string) => dialog()?.querySelector<HTMLButtonElement>(`button[aria-label^="${label}: "]`);
const shown = () => [field("Branch or tag"), field("Folder")].map((one) => one?.textContent);
const rows = () => [...document.querySelectorAll<HTMLElement>("[role=option]")];
/** In any dialog, as one lies over the other. */
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].findLast(
    (one) => one.textContent.trim() === name && !one.disabled,
  );
const row = (name: string) => rows().find(({ textContent }) => textContent.startsWith(name));

it("has the branch and the folder of a repository chosen from what is there", { timeout: 30_000 }, async () => {
  const app = await openApp(["Tidewatch"]);
  const { server } = app;
  const comes = (what: ReadonlyArray<string>) =>
    app.until(what.join(" and "), () => JSON.stringify(shown()) === JSON.stringify(what));
  const press = async (name: string) => {
    await app.until(name, () => row(name) !== undefined);
    flushSync(() => row(name)?.click());
  };
  const pressButton = async (name: string) => {
    await app.until(name, () => button(name) !== undefined);
    flushSync(() => button(name)?.click());
  };
  const open = (label: string) => {
    flushSync(() => field(label)?.click());
  };
  server.answer("skills.list", () => []);
  server.answer("skills.servers", () => []);
  server.answer("skills.refs", () => ({ main: "main", branches: ["dev", "feature/small", "main"], tags: ["v1"] }));
  server.answer("skills.folders", ({ ref }) => ({
    folders: (ref === "dev" ? FOLDERS.dev : ref === "feature/small" ? FOLDERS.small : FOLDERS.main).map((path) => ({
      path,
      skills: path === "docs" ? 0 : 1,
    })),
    isCut: false,
  }));
  server.refuse(
    "skills.refs",
    new Rejected({ reason: { _tag: "Unavailable" }, detail: WHY }),
    ({ url }) => url === PRIVATE,
  );
  server.answer("skills.look", () => ({ id: OfferId.make("offer"), skills: [] }));
  window.history.pushState(null, "", "/?settings=skills");
  await pressButton("Add");
  await app.until("the dialog", () => dialog() !== undefined);
  const type = (address: string) => {
    const input = dialog()?.querySelector<HTMLInputElement>("input[required]");
    flushSync(() => {
      if (input !== null && input !== undefined) {
        typeInto(input, address);
      }
    });
  };

  // A page of a folder as it is copied, on a branch that has a slash in its name.
  type("https://git.example/skills/tree/feature/small/docs");
  await comes(["feature/small", "docs"]);

  type("https://git.example/skills");
  await comes(["main", "Whole repository"]);
  open("Folder");
  await press("skills");
  await press("office");
  await press("All of office");
  await comes(["main", "skills/office"]);

  // Another branch keeps the folder if it has it.
  open("Branch or tag");
  await press("dev");
  await comes(["dev", "skills/office"]);
  open("Branch or tag");
  await press("feature/small");
  await comes(["feature/small", "Whole repository"]);
  open("Branch or tag");
  await press("main");
  await comes(["main", "skills/office"]);

  await pressButton("Continue");
  await app.until("the question", () => server.asked("skills.look").length > 0);
  // Of the main one none is said, so that it stays that one.
  expect(server.asked("skills.look")).toMatchObject([
    { place: { url: "https://git.example/skills", ref: null, folder: "skills/office", credential: null } },
  ]);
  await pressButton("Back");

  type(PRIVATE);
  await app.until("why not", () => dialog()?.textContent.includes(WHY) === true);
  expect([field("Branch or tag")?.disabled, field("Folder")?.disabled]).toEqual([true, true]);

  // What was there is not taken for what is asked for now.
  type("https://git.example/skills");
  await comes(["main", "Whole repository"]);
  server.withhold("skills.refs");
  type("https://git.example/other");
  await comes(["Default branch", "Whole repository"]);
  expect(dialog()?.textContent).not.toContain(WHY);
});
