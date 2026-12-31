import { draw } from "./draw.ts";

import { OneOf } from "@loft/ui/fields";
import { useState } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const WAYS = [
  { id: "once", name: "Once" },
  { id: "daily", name: "Every day" },
] as const;

it("is a choice of one, which another press on the same one does not take back", () => {
  const chosen: Array<string> = [];
  const Form = () => {
    const [way, setWay] = useState<(typeof WAYS)[number]["id"]>();
    return (
      <OneOf
        label="When"
        options={WAYS}
        value={way}
        onChange={(next) => {
          chosen.push(next);
          setWay(next);
        }}
      />
    );
  };
  const { place } = draw(<Form />);
  const all = () => [...place.querySelectorAll<HTMLElement>("[role=radiogroup] [role=radio]")];
  const checked = () => all().map((one) => [one.textContent, one.getAttribute("aria-checked")]);
  const press = (name: string) => {
    flushSync(() => {
      all()
        .find((one) => one.textContent === name)
        ?.click();
    });
  };
  expect(checked()).toEqual([
    ["Once", "false"],
    ["Every day", "false"],
  ]);
  press("Every day");
  press("Every day");
  expect(checked()).toEqual([
    ["Once", "false"],
    ["Every day", "true"],
  ]);
  press("Once");
  expect(checked()).toEqual([
    ["Once", "true"],
    ["Every day", "false"],
  ]);
  expect(chosen).toEqual(["daily", "once"]);
});
