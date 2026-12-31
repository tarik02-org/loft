import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import type { ItemContent } from "@loft/domain/Thread";
import { expect, it } from "vite-plus/test";

import { NOTICE } from "../Notice.ts";
import { AccountId } from "../contract/Forge.ts";
import { spokenLinks } from "./spokenLinks.ts";

const user = (text: string): ItemContent => ({ _tag: "User", text });
const result = (name: string, text: string, more = {}): ItemContent => ({
  _tag: "ToolResult",
  callId: CallId.make("c"),
  name,
  text,
  isError: false,
  ...more,
});
const PULL = "https://github.com/acme/app/pull/12";

it("takes pages from messages, without what stands around them", () => {
  const texts = [
    `Look at ${PULL}.`,
    `[this one](${PULL}) please`,
    `(${PULL}/files?w=1#diff-1), then ${PULL}`,
    `**${PULL}**`,
    "https://acme.atlassian.net/browse/ABC-12?focusedCommentId=1",
  ];
  expect(texts.map((text) => spokenLinks(user(text)))).toEqual([
    [PULL],
    [PULL],
    [`${PULL}/files`, PULL],
    [PULL],
    ["https://acme.atlassian.net/browse/ABC-12"],
  ]);
});

it("leaves out pages that can be of no pull request or issue", () => {
  expect(spokenLinks(user("https://github.com/acme/app and http:// and https://example.com/docs"))).toEqual([]);
});

it("takes mentions of its own things, and of no others", () => {
  const own = "loft:coding/pull/a1/acme/app/12";
  expect(spokenLinks(user(`[@Fix](${own}) and [@Shop](loft:aperture/session/1) and [@T](loft:thread/12)`))).toEqual([
    own,
  ]);
});

it("takes what its tools were about, and not what is written there", () => {
  const read = JSON.stringify({
    pull: "acme/app#12",
    url: PULL,
    text: 'see https://github.com/acme/app/pull/99 and "url":"https://github.com/acme/app/pull/98"',
  });
  const watched = JSON.stringify({ now: { title: "x", url: PULL } });
  const ours = [
    ["pulls__read", read],
    ["pulls__watch", watched],
    ["issues__read", read],
  ] as const;
  expect(ours.map(([name, text]) => spokenLinks(result(name, text)))).toEqual(ours.map(() => [PULL]));
  expect(spokenLinks(result("bash", read))).toEqual([]);
  expect(spokenLinks(result("pulls__read", read, { isError: true }))).toEqual([]);
});

it("takes what a script asked its tools, also where the answer was cut", () => {
  const output = JSON.stringify({ pull: "acme/app#12", url: PULL, text: "x".repeat(100) }).slice(0, 90);
  const calls = [{ callId: CallId.make("c/1"), name: "pulls__read", input: "{}", state: "done", error: null, output }];
  expect(spokenLinks(result("codemode", "done", { calls }))).toEqual([PULL]);
});

it("takes notices, for as long as their data is there", () => {
  const notice = NOTICE.make({
    ref: { accountId: AccountId.make("a1"), repository: "acme/app", kind: "pull", number: 12 },
    name: "acme/app#12",
    url: PULL,
    note: null,
    news: { happened: ["merged"], title: "https://github.com/acme/app/pull/99", state: "merged" },
  });
  expect(spokenLinks(notice)).toEqual([PULL]);
  // Its data was deleted.
  expect(spokenLinks({ ...notice, data: null })).toEqual([]);
  expect(spokenLinks({ _tag: "Report", threadId: ThreadId.make("t"), title: "", state: "done", text: PULL })).toEqual(
    [],
  );
});
