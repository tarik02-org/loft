import { draw, typeInto } from "./draw.ts";
import { PHONE, sizePage, WIDE } from "./page.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { Select, SelectSeveral } from "@loft/ui/select";
import type { SelectOption, SelectOptionGroup } from "@loft/ui/select";
import * as Effect from "effect/Effect";
import { useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { afterEach, expect, it } from "vite-plus/test";

// A list of choices has a search as soon as there are many, whoever draws it.

const PORTS = ["Bergen", "Bremen", "Cork", "Gdansk", "Genoa", "Lagos", "Malmo", "Nantes", "Odesa", "Porto", "Riga"];
const optionsOf = (names: ReadonlyArray<string>) =>
  names.map((name): [string, string] => [name.toLowerCase(), `${name} harbour`]);

afterEach(() => {
  sizePage(WIDE);
});

const until = (what: string, isSo: () => boolean) =>
  Effect.runPromise(waitUntil(what, (found: boolean) => found)(Effect.sync(isSo)));
const rows = () => [...document.querySelectorAll<HTMLElement>("[role=option]")];
const names = () => rows().map((row) => row.textContent);
const chosen = () => rows().filter((row) => row.getAttribute("aria-selected") === "true");
const press = (element: Element | null | undefined) => {
  flushSync(() => {
    if (element instanceof HTMLElement) {
      element.click();
    }
  });
};
const search = () => document.querySelector<HTMLInputElement>("[role=dialog] input");

/** Opens the only field there is. */
async function open(children: ReactNode) {
  const { place } = draw(children);
  const field = place.querySelector<HTMLElement>("[role=combobox]");
  press(field);
  await until("the list", () => rows().length > 0);
  return { place, says: () => field?.textContent };
}
const find = async (words: string, found: ReadonlyArray<string>) => {
  const field = search();
  if (field === null) {
    throw new Error("There is no search");
  }
  flushSync(() => {
    typeInto(field, words);
  });
  await until(`only ${found.join(", ")}`, () => JSON.stringify(names()) === JSON.stringify(found));
  return field;
};

function Form({ options }: { readonly options: ReadonlyArray<SelectOption | SelectOptionGroup> }) {
  return (
    <form>
      <Select name="port" defaultValue="genoa" aria-label="Port" options={options} />
    </form>
  );
}
const sent = (place: HTMLElement) => {
  const form = place.querySelector("form");
  return form === null ? null : new FormData(form).get("port");
};

it("has no search for a few", async () => {
  await open(<Form options={optionsOf(PORTS.slice(0, 10))} />);
  expect([rows().length, search()]).toEqual([10, null]);
});

it("has one for many, which has the focus", async () => {
  await open(<Form options={optionsOf(PORTS)} />);
  expect(rows()).toHaveLength(11);
  await until("the focus in the search", () => search() !== null && document.activeElement === search());
});

it("finds by words in any order, chooses with Enter, and a form has what was chosen", async () => {
  const { place, says } = await open(<Form options={optionsOf(PORTS)} />);
  expect([sent(place), chosen().map((row) => row.textContent)]).toEqual(["genoa", ["Genoa harbour"]]);
  const field = await find("harb od", ["Odesa harbour"]);
  flushSync(() => {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await until("the choice", () => sent(place) === "odesa");
  expect(says()).toBe("Odesa harbour");
  await until("the list gone", () => rows().length === 0);
});

it("keeps groups, finds all of one by its heading, and refuses what cannot be chosen", async () => {
  const { place } = await open(
    <Form
      options={[
        ["any", "Anywhere"],
        { heading: "North", options: optionsOf(PORTS.slice(0, 5)) },
        { heading: "South", options: [...optionsOf(PORTS.slice(5)), ["faro", "Faro", null, "Closed"]] },
      ]}
    />,
  );
  expect(
    [...document.querySelectorAll("[role=group]")].map((group) => group.querySelectorAll("[role=option]").length),
  ).toEqual([1, 5, 7]);
  await find("south ri", ["Riga harbour"]);
  await find("faro", ["FaroClosed"]);
  press(rows()[0]);
  expect(sent(place)).toBe("genoa");
  await find("atlantis", []);
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("No results");
});

it("gives the focus back to its field in a narrow window", async () => {
  sizePage(PHONE);
  const { place } = await open(<Form options={optionsOf(PORTS)} />);
  await until("the focus in the search", () => search() !== null && document.activeElement === search());
  press(rows()[0]);
  await until("the list gone", () => rows().length === 0);
  await until("the focus in the field", () => document.activeElement === place.querySelector("[role=combobox]"));
  expect(sent(place)).toBe("bergen");
});

it("opens from below on a phone, and brings no keyboard", async () => {
  sizePage(PHONE);
  Object.defineProperty(navigator, "maxTouchPoints", { value: 5, configurable: true });
  const { place } = await open(<Form options={optionsOf(PORTS)} />);
  expect(document.querySelector("[role=dialog] h2")?.textContent).toBe("Port");
  await until(
    "the focus in the list",
    () => search()?.closest("[role=dialog]")?.contains(document.activeElement) === true,
  );
  expect(document.activeElement).not.toBe(search());
  await find("cork", ["Cork harbour"]);
  press(rows()[0]);
  await until("the choice", () => sent(place) === "cork");
  await until("the list gone", () => rows().length === 0);
});

it("chooses several, stays open with what was found, and takes all away by its first row", async () => {
  const heard: Array<ReadonlyArray<string>> = [];
  const Several = () => {
    const [ports, setPorts] = useState<ReadonlyArray<string>>([]);
    return (
      <SelectSeveral
        aria-label="Port"
        none="All ports"
        countOf={(count) => `${count} ports`}
        options={optionsOf(PORTS)}
        value={ports}
        onChange={(next) => {
          heard.push(next);
          setPorts(next);
        }}
      />
    );
  };
  const { says } = await open(<Several />);
  expect([says(), chosen().map((row) => row.textContent)]).toEqual(["All ports", ["All ports"]]);
  await find("ga", ["Riga harbour"]);
  await find("g", ["Bergen harbour", "Gdansk harbour", "Genoa harbour", "Lagos harbour", "Riga harbour"]);
  press(rows()[0]);
  press(rows()[4]);
  expect(search()?.value).toBe("g");
  expect(says()).toBe("Bergen harbour, Riga harbour");
  press(rows()[2]);
  expect(says()).toBe("3 ports");
  press(rows()[0]);
  press(rows()[2]);
  expect(says()).toBe("Riga harbour");
  await find("", ["All ports", ...PORTS.map((name) => `${name} harbour`)]);
  press(rows()[0]);
  expect(says()).toBe("All ports");
  expect(heard).toEqual([["bergen"], ["bergen", "riga"], ["bergen", "riga", "genoa"], ["riga", "genoa"], ["riga"], []]);
});
