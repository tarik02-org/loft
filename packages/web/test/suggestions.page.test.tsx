import { ZoneId } from "@loft/domain/Zone";
import { draw } from "./draw.ts";

import type { Mention } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import type { SuggestProps } from "@loft/plugin/web/Suggested";
import { Suggestions } from "@loft/plugin/web/Suggestions";
import { Tips } from "@loft/ui/Tip";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { createRef } from "react";
import { flushSync } from "react-dom";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { PluginSuggestions } from "../src/components/editor/PluginSuggestions.tsx";
import { SuggestionList } from "../src/components/editor/SuggestionList.tsx";
import type { SuggestionKeys } from "../src/components/editor/SuggestionList.tsx";
import { contributedTo } from "@loft/plugin/host/contributed";
import type * as Plugins from "../src/plugins/plugins.ts";

// What `@` offers: things of plugins, each by itself, and Loft's own.

const Mark = () => null;
const HARBOUR = PluginId.make("harbour");
let met: Array<string> = [];

const People = ({ query, children }: SuggestProps) =>
  children([
    {
      title: "People",
      rows: [
        { kind: "person", id: "anna", label: "Anna", hint: `@anna for ${query}`, Mark },
        {
          kind: "person",
          id: "deploys",
          label: "Deploys",
          isBot: true,
          tag: "New",
          Mark,
          onChoose: () => met.push("deploys"),
        },
      ],
      notes: [
        { id: "slow", name: "Slow service" },
        { id: "shut", name: "Shut service", problem: "Sign in again" },
      ],
    },
  ]);
const Broken = (): never => {
  throw new Error("This one broke");
};
const contributed = (...suggests: ReadonlyArray<typeof People>) =>
  suggests.map((Suggest) => contributedTo(Suggestions, HARBOUR, { sign: "@", Suggest }));

let shown: ReturnType<typeof contributed> = [];
vi.mock("../src/plugins/plugins.ts", async (original) => ({
  ...(await original<typeof Plugins>()),
  usePlugins: () => ({ infos: undefined, contributed: shown }),
}));
afterEach(() => {
  met = [];
});

/** Draws what is offered for a query, with one thing of Loft's own. */
function offer(...suggests: ReadonlyArray<typeof People>) {
  shown = contributed(...suggests);
  const chosen: Array<Mention> = [];
  const keys = createRef<SuggestionKeys>();
  const field = document.createElement("div");
  const editor = new Editor({ element: field, extensions: [StarterKit] });
  const { place } = draw(
    <Tips>
      <PluginSuggestions sign="@" query="an" zoneId={ZoneId.make("home")}>
        {(groups) => (
          <SuggestionList
            keys={keys}
            editor={editor}
            suggesting={{
              sign: "@",
              query: "an",
              isAtStart: true,
              choose: (mention) => chosen.push(mention),
              write: () => undefined,
            }}
            own={[{ kind: "project", id: "p", label: "Anchors", hint: "" }]}
            groups={groups}
            notes={[]}
            place="above"
          />
        )}
      </PluginSuggestions>
    </Tips>,
  );
  const press = (key: string) => {
    let isTaken = false;
    flushSync(() => {
      isTaken = keys.current?.(new KeyboardEvent("keydown", { key })) ?? false;
    });
    return isTaken;
  };
  const rows = () => [...place.querySelectorAll("[role=option]")].map(({ textContent }) => textContent);
  const current = () => place.querySelector("[aria-selected=true]")?.textContent;
  return { place, chosen, press, rows, current };
}

it("offers what plugins have before Loft's own things, and says who is still asked", () => {
  const { place, rows } = offer(People);
  expect(rows()).toEqual(["Anna@anna for an", "DeploysBotNew", "Anchorsproject"]);
  const said = place.textContent;
  expect(said).toContain("Shut service: Sign in again");
  expect(place.querySelector('[aria-label="Loading from Slow service"]')).not.toBeNull();
});

it("chooses with the keys across all groups, as a mention of who offered it", () => {
  const { chosen, press, current } = offer(People);
  expect(press("ArrowDown")).toBe(true);
  expect(current()).toContain("Deploys");
  press("Enter");
  expect(chosen).toEqual([{ plugin: "harbour", kind: "person", id: "deploys", label: "Deploys" }]);
  expect(met).toEqual(["deploys"]);
  press("ArrowDown");
  press("Tab");
  expect(chosen[1]).toEqual({ kind: "project", id: "p", label: "Anchors" });
  press("ArrowDown");
  // Round to the first.
  expect(current()).toContain("Anna");
  expect(press("a")).toBe(false);
});

const Strangers =
  (rows: ReadonlyArray<string>, isAsked: boolean, isComplete = false) =>
  ({ children }: SuggestProps) =>
    children([
      {
        title: "In the services",
        rowsLater: 3,
        isComplete,
        rows: rows.map((label) => ({ kind: "person", id: label, label, tag: "New", Mark })),
        notes: isAsked ? [{ id: "pier", name: "Pier" }] : [],
      },
    ]);

it("has strangers last, whose place is there before they are", () => {
  const [asked, answered] = [offer(Strangers([], true), People), offer(Strangers(["Anchor", "Anton"], false), People)];
  expect(asked.rows()).toEqual(["Anna@anna for an", "DeploysBotNew", "Anchorsproject"]);
  expect(answered.rows()).toEqual([...asked.rows(), "AnchorNew", "AntonNew"]);
  const lines = ({ place }: typeof asked) => [...place.querySelectorAll('[aria-label="In the services"] > *')].length;
  expect(lines(asked)).toBe(4);
  expect(lines(answered)).toBe(4);
  expect(asked.place.querySelector('[aria-label="Asking Pier"]')).not.toBeNull();
  expect(answered.current()).toBe(asked.current());
});

it("ends above the place of strangers once nobody is found, which stays free below it", () => {
  const { place, rows } = offer(Strangers([], false, true), People);
  expect(rows()).toEqual(["Anna@anna for an", "DeploysBotNew", "Anchorsproject"]);
  expect(place.querySelector('[role=listbox] [aria-label="In the services"]')).toBeNull();
  const below = place.querySelector("[role=listbox]")?.parentElement?.nextElementSibling;
  expect(below?.children).toHaveLength(4);
  // One is found, so there is a title.
  const some = offer(Strangers(["Anchor"], false, true)).place;
  expect(some.querySelectorAll('[aria-label="In the services"] > *')).toHaveLength(2);
  expect(some.querySelector("[role=listbox]")?.parentElement?.nextElementSibling?.children).toHaveLength(2);
});

it("offers the rest where a plugin breaks", () => {
  expect(offer(Broken, People).rows()).toHaveLength(3);
  expect(offer(Broken).rows()).toEqual(["Anchorsproject"]);
});
