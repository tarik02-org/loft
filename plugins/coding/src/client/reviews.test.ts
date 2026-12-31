import { expect, it } from "vite-plus/test";

import type { Entry, Person } from "../contract/Forge.ts";
import { openThreadsOf, reviewersOf } from "./reviews.ts";

const person = (login: string, isBot = false): Person => ({ login, name: null, avatarUrl: null, isBot });
const comment = (author: Person) => ({ id: author.login, author, body: "", at: 0, url: null });
const said = (login: string, verdict: Extract<Entry, { _tag: "Reviewed" }>["verdict"]): Entry => ({
  _tag: "Reviewed",
  verdict,
  comment: comment(person(login)),
});
const verdicts = (entries: ReadonlyArray<Entry>, asked: ReadonlyArray<string> = []) =>
  Object.fromEntries(
    reviewersOf({ author: person("ann"), reviewers: asked.map((login) => person(login)), entries }).map(
      ({ person: { login }, verdict }) => [login, verdict],
    ),
  );

it("has the last verdict of each, which a remark does not take back", () => {
  expect(verdicts([said("bob", "changesRequested"), said("bob", "commented")])).toEqual({ bob: "changesRequested" });
  expect(verdicts([said("bob", "changesRequested"), said("bob", "approved")])).toEqual({ bob: "approved" });
  expect(verdicts([said("bob", "approved"), said("bob", "dismissed")])).toEqual({ bob: "commented" });
});

it("has those who were asked too, and not the author", () => {
  expect(verdicts([said("ann", "commented"), said("bob", "approved")], ["bob", "eve"])).toEqual({
    bob: "approved",
    eve: "asked",
  });
});

it("counts threads that are not settled, and those of bots by themselves", () => {
  const thread = (id: string, isResolved: boolean, author = person("bob")): Entry => ({
    _tag: "Discussion",
    id,
    path: "a.ts",
    line: 1,
    side: "new",
    isResolved,
    isOutdated: false,
    comments: [comment(author)],
  });
  const entries = [thread("1", false), thread("2", true), thread("3", false, person("robot", true))];
  expect(openThreadsOf({ entries }).map(({ id }) => id)).toEqual(["1"]);
});
