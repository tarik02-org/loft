import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { ComputerFooter } from "../pages/ComputerFooter.tsx";
import { Server } from "../src/address.ts";
import type { ComputerSaved } from "../src/contract.ts";

const OPEN_WAY = "Without HTTPS, anyone on the network path could run commands on this computer";
const nothing = () => undefined;
const drawn = (openWay: string | null, saved?: ComputerSaved) =>
  renderToStaticMarkup(
    createElement(ComputerFooter, {
      first: {
        server: Server.make("http://10.0.0.7:4400"),
        now: null,
        problem: null,
        closes: true,
        home: "/home/kim",
        openWay,
      },
      saved,
      refused: "Couldn't add this computer",
      isBusy: false,
      maySave: true,
      onSave: nothing,
      onRemove: nothing,
    }),
  );

it("warns of a way that others could be on before anything is added, and the button says that too", () => {
  expect(drawn(OPEN_WAY)).toContain(OPEN_WAY);
  expect(drawn(OPEN_WAY)).toContain(">Add anyway</button>");
  expect(drawn(null)).not.toContain(OPEN_WAY);
  expect(drawn(null)).toContain(">Add</button>");
});

it("says what was not done and why, right above the button", () => {
  expect(drawn(OPEN_WAY, { _tag: "Problem", words: "The disk is full" })).toMatch(
    /role="alert".*add this computer.*The disk is full.*>Add anyway<\/button>/,
  );
});
