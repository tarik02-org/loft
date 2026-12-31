import { expect, it } from "vite-plus/test";

import { BrowserId } from "../src/Browser.ts";
import { othersAt } from "../src/client/people.ts";
import { makeSight } from "../src/client/sight.ts";

const id = BrowserId.make("one");
const page = (tab: number) => ({ tab, title: `Page ${tab}`, url: `https://example.com/${tab}` });
const seen = ({ store }: ReturnType<typeof makeSight>) => {
  const { live, gone } = store.getState();
  return { live: [...live.values()].map(({ tabs }) => tabs.map(({ tab }) => tab)), gone: [...gone] };
};

it("keeps what each connection sees, and takes a tab that one saw closing for gone until it is there again", () => {
  const sight = makeSight();
  sight.sees(1, { id, tabs: [page(1), page(2)], shared: [] });
  sight.sees(1, { id, tabs: [page(1)], shared: [] });
  expect(seen(sight)).toEqual({ live: [[1]], gone: ["one/2"] });
  sight.sees(2, { id, tabs: [page(2)], shared: [] });
  expect(seen(sight)).toEqual({ live: [[1], [2]], gone: [] });
});

it("knows nothing of tabs whose connection has ended, as they may go on", () => {
  const sight = makeSight();
  sight.sees(1, { id, tabs: [page(1)], shared: [] });
  sight.sees(1, undefined);
  expect(seen(sight)).toEqual({ live: [], gone: [] });
});

it("takes a tab that a person closes here for gone at once", () => {
  const sight = makeSight();
  sight.sees(1, { id, tabs: [page(1)], shared: [] });
  sight.closes({ id, tab: 1 });
  expect(seen(sight)).toEqual({ live: [[1]], gone: ["one/1"] });
});

it("knows of a tab that somebody else is at: an agent in its turn, or a person who looks at it", () => {
  const sight = makeSight();
  sight.sees(1, { id, tabs: [page(1), page(2), page(3)], shared: [2] });
  sight.works([{ id, tab: 3 }]);
  const shared = () => [1, 2, 3].filter((tab) => sight.isShared({ id, tab }));
  expect(shared()).toEqual([2, 3]);
  sight.works([]);
  sight.sees(1, { id, tabs: [page(1), page(2), page(3)], shared: [] });
  expect(shared()).toEqual([]);
});

const member = (memberId: number, name: string, tab: number | undefined, agent = false) => ({
  id: memberId,
  name,
  tab,
  agent,
});

it("takes neither agents nor other windows of Loft for somebody else", () => {
  const members = [
    member(1, "Loft", 1),
    member(2, "Loft", 2),
    member(3, "Loft", 3, true),
    member(4, "Noor", 4),
    member(5, "Kim", 4),
    member(6, "Ada", undefined),
  ];
  expect(othersAt({ you: 1, members })).toEqual([4]);
});
