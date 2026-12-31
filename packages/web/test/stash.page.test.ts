import { oneHere, openApp } from "./app.ts";

import { expect, it } from "vite-plus/test";

const app = await openApp(["Release", "Tides"]);
const keyS = () => app.key("s", { ctrlKey: true, code: "KeyS" });
const isEmpty = () => app.until("an empty field", () => app.written().trim() === "");

it("puts a message away with a key, and takes the only one back in another thread", async () => {
  await app.open("Release");
  app.focusMessage();
  await app.write("Does the migration run on a copy?");
  expect(keyS()).toBe(true);
  await isEmpty();
  await app.button("Stash, 1");
  await app.open("Tides");
  app.focusMessage();
  keyS();
  await app.until("the message", () => app.written().includes("Does the migration run on a copy?"));
  await app.until("an empty stash", () => oneHere("[aria-label='Stash, 1']") === null);
});

it("lists several, and takes the one that is found below what is written", async () => {
  await app.open("Release");
  for (const text of ["Ask for a window seat", "Order the buoys"]) {
    app.focusMessage();
    await app.write(text);
    keyS();
    await isEmpty();
  }
  await app.write("First of all");
  await app.press("Stash, 2");
  const search = document.querySelector<HTMLInputElement>("[aria-label='Search the stash']");
  expect(search).not.toBeNull();
  expect([...document.querySelectorAll("[role=option]")].map(({ textContent }) => textContent)).toEqual([
    expect.stringContaining("Order the buoys"),
    expect.stringContaining("Ask for a window seat"),
  ]);
  document.querySelectorAll<HTMLElement>("[role=option]")[1]?.click();
  await app.until("both", () => /First of all.*Ask for a window seat/.test(app.written()));
  await app.button("Stash, 1");
});
