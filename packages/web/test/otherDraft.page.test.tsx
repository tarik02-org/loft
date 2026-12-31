import { draw } from "./draw.ts";

import { ViewsContext } from "@loft/plugin/host/clientContexts";
import { draftAt, othersAt } from "@loft/plugin/host/viewValues";
import { OtherDraft } from "@loft/plugin/kit/OtherDraft";
import type { ViewStore } from "@loft/plugin/client/view";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { views } from "./keptViews.ts";

const TEXT = draftAt("a");
const WITH = draftAt("a with");

const offered = (store: ViewStore) => {
  const { place } = draw(
    <ViewsContext value={{ place: store, person: store, tab: "", path: [] }}>
      <OtherDraft names={["a", "a with"]} />
    </ViewsContext>,
  );
  return {
    words: () => place.textContent,
    press: (name: string) => {
      flushSync(() => {
        [...place.querySelectorAll("button")].find(({ textContent }) => textContent === name)?.click();
      });
    },
  };
};

it("offers another draft with what belongs to it, and changes them to and fro", () => {
  const store = views();
  const { words, press } = offered(store);
  expect(words()).toBe("");
  flushSync(() => {
    store.set(TEXT, "here");
    store.set(othersAt(TEXT), ["first", "there"]);
    store.set(othersAt(WITH), [{ model: "echo" }]);
  });
  expect(words()).toContain("Another draft exists");
  press("Switch");
  expect([store.latest(TEXT), store.latest(WITH)]).toEqual(["there", { model: "echo" }]);
  expect([store.latest(othersAt(TEXT)), store.latest(othersAt(WITH))]).toEqual([["first", "here"], undefined]);
  press("Switch");
  expect([store.latest(TEXT), store.latest(othersAt(TEXT))]).toEqual(["here", ["first", "there"]]);
});

it("lets go of one after another, and says nothing once there is none", () => {
  const store = views();
  store.set(TEXT, "here");
  store.set(othersAt(TEXT), ["first", "there"]);
  const { words, press } = offered(store);
  press("Discard");
  expect(store.latest(othersAt(TEXT))).toEqual(["first"]);
  press("Discard");
  expect(store.latest(othersAt(TEXT))).toBeUndefined();
  expect([words(), store.latest(TEXT)]).toEqual(["", "here"]);
});
