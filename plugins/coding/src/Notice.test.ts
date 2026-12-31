import * as Option from "effect/Option";
import { expect, it } from "vite-plus/test";

import { NOTICE, summaryOf } from "./Notice.ts";
import type { News, Notice } from "./Notice.ts";
import { AccountId } from "./contract/Forge.ts";

const notice = (number: number, news: Partial<News>): Notice => ({
  ref: { accountId: AccountId.make("host"), repository: "acme/app", kind: "pull", number },
  name: `acme/app#${number}`,
  url: `https://host/acme/app/pull/${number}`,
  note: null,
  news: { happened: [], title: "Fix", state: "open", ...news },
});
const together = (...all: ReadonlyArray<ReadonlyArray<string>>) => {
  const [first = NOTICE.make(notice(1, {})), ...others] = all.map((happened) => NOTICE.make(notice(1, { happened })));
  const item = NOTICE.news?.together([first, ...others]);
  return item === undefined
    ? undefined
    : Option.getOrUndefined(Option.map(NOTICE.read(item), (one) => summaryOf(one.news)));
};

it("counts comments together, and says of checks what they came to last", () => {
  expect(together(["a new comment"], ["2 new comments"], ["2 new comments"])).toBe("5 new comments");
  expect(together(["checks failing", "a new comment"], ["merged"], ["checks passing"])).toBe(
    "merged, checks passing, a new comment",
  );
  expect(together(["reopened"], ["reopened"])).toBe("reopened");
});

const noted = (note: string) => NOTICE.make({ ...notice(1, { happened: ["merged"] }), note });
/** The note of one that stands below another. */
const shown = (before: string, note: string) => {
  const item = NOTICE.news?.since(noted(before), noted(note));
  return item === undefined ? undefined : Option.getOrUndefined(NOTICE.read(item))?.note;
};
it("says the note of the agent again only where it is another", () => {
  expect([shown("Tell me", "Tell me"), shown("Tell me", "Merge it")]).toEqual([null, "Merge it"]);
});

const about = (one: Notice) => NOTICE.news?.about(NOTICE.make(one));
it("is about one pull request, whatever that is called by now", () => {
  expect(about(notice(1, { title: "Fix it" }))).toBe(about(notice(1, {})));
  expect(about(notice(2, {}))).not.toBe(about(notice(1, {})));
});
