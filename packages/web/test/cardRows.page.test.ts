import { PHONE, sizePage } from "./page.ts";
import { openApp } from "./app.ts";

import { it, expect } from "vite-plus/test";

const link = (where: string) =>
  [...document.querySelectorAll(`${where} a`)].find((one) => one.textContent.includes("tides"));

it("draws the same row with the saved desktop and phone layouts in turn", async () => {
  const app = await openApp(["tides"], (server) => {
    server.answer("views.watch", ({ owner }) => [
      {
        isAll: true,
        at: 1,
        values:
          owner === null
            ? ["desktop", "mobile"].map((surface) => ({
                tab: "",
                key: `rows/${surface}`,
                value: JSON.stringify({
                  top: surface === "desktop" ? ["time", "title:wrap"] : ["title:truncate"],
                  middle: [],
                  bottom: [],
                  hidden: [],
                }),
              }))
            : [],
      },
    ]);
  });

  await app.open("tides");
  await app.until("the desktop row", () => link("nav") !== undefined);
  expect(link("nav")?.textContent).toMatch(/^.+tides$/);

  sizePage(PHONE);
  await app.touch("Back");
  await app.until("the phone row", () => link("section") !== undefined);
  expect(link("section")?.textContent).toBe("tides");
});
