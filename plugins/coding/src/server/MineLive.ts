import { throughOutages } from "@loft/database/statements";
import { Self } from "@loft/plugin/Self";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { Accounts } from "../contract/Accounts.ts";
import type { ForgeAdapter, ChangedIssue, ChangedPull } from "../contract/Adapters.ts";
import { isFor, isOver, itemKey } from "../contract/Forge.ts";
import type { AccountId, ItemRef, MyIssue, MyPull } from "../contract/Forge.ts";
import { TOPICS } from "../topics.ts";
import { Forges } from "./Forges.ts";
import { Mine } from "./Mine.ts";
import { COUNTED, makeOverAccounts } from "./overAccounts.ts";
import { makeReading } from "./reading.ts";

const ROUND = "1 minute";

export const makeMine = Effect.fn("makeMine")(function* () {
  const accounts = yield* Accounts;
  const forges = yield* Forges;
  const turnedOff = yield* TurnedOff;
  const { tell } = yield* Self;
  const reading = yield* makeReading();
  let viewers = 0;

  /** The accounts on hosts that have such a thing, but for those that are turned off, or are there for something else. */
  const on = (what: "code" | "issues") =>
    Effect.gen(function* () {
      const adapters = yield* forges.adapters;
      const having = (yield* accounts.list).filter((account) => {
        const adapter: ForgeAdapter | undefined = adapters.get(account.kind);
        return adapter?.[what] !== undefined && isFor(account, adapter.forge);
      });
      const there = yield* Effect.filter(having, ({ id }) => Effect.map(turnedOff.has(id), (off) => !off));
      return there.map(({ id }) => id);
    });
  const pulls = yield* makeOverAccounts<MyPull>({
    accounts: on("code"),
    read: reading.mine,
    onNews: tell(TOPICS.mine),
  });
  const issues = yield* makeOverAccounts<MyIssue>({
    accounts: on("issues"),
    read: reading.myIssues,
    onNews: tell(TOPICS.myIssues),
  });

  yield* Effect.suspend(() => (viewers > 0 ? throughOutages(pulls.refresh(COUNTED)) : Effect.void)).pipe(
    Effect.catchDefect((defect) => Effect.logError("Pull requests were not looked for", { defect })),
    Effect.repeat(Schedule.spaced(ROUND)),
    Effect.forkScoped,
  );

  /** Tells of a pull request or an issue whether it is this one, whichever account sees it. */
  const same = Effect.fnUntraced(function* (ref: ItemRef) {
    const all = yield* accounts.list;
    const addressOf = (id: AccountId) => all.find((one) => one.id === id)?.address;
    const key = itemKey(addressOf(ref.accountId), ref);
    return (one: Pick<MyPull | MyIssue, "ref">) => itemKey(addressOf(one.ref.accountId), one.ref) === key;
  });
  const note = Effect.fn("Mine.note")(function* (ref: ItemRef, done: "over" | "reviewed") {
    const isIt = yield* same(ref);
    yield* ref.kind === "issue"
      ? issues.note((all) => all.filter((issue) => done !== "over" || !isIt(issue)))
      : pulls.note((all) =>
          all.flatMap((pull) =>
            !isIt(pull) ? [pull] : done === "over" ? [] : [pull.why === "asked" ? { ...pull, why: "other" } : pull],
          ),
        );
  });

  const pullsInMine = pulls.known;
  const lookAtPulls = pulls.look;
  const issuesInMine = issues.known;
  const lookAtIssues = issues.look;

  const shownInMine = Effect.acquireRelease(
    Effect.sync(() => {
      viewers += 1;
    }),
    () =>
      Effect.sync(() => {
        viewers -= 1;
      }),
  );

  const changed = Effect.fn("Mine.changed")(function* (
    ref: ItemRef,
    { number: _number, ...now }: ChangedPull | ChangedIssue,
  ) {
    if (isOver(now.state)) {
      yield* note(ref, "over");
      return;
    }
    const isIt = yield* same(ref);
    const me = (yield* accounts.list).find(({ id }) => id === ref.accountId)?.person.login;
    const isBack = (known: ReadonlyArray<MyPull | MyIssue>, id: AccountId) =>
      id === ref.accountId && now.author?.login === me && !known.some(isIt);
    if ("head" in now) {
      const { url, title, labels, updatedAt, state, head } = now;
      const shown = { url, title, labels, updatedAt, state, head };
      yield* pulls.note((all, id) =>
        isBack(all, id)
          ? [{ ...shown, ref, author: null, merging: "unknown", why: "own" }, ...all]
          : all.map((pull) => (isIt(pull) ? { ...pull, ...shown } : pull)),
      );
    } else {
      yield* issues.note((all, id) =>
        isBack(all, id)
          ? [{ ...now, ref, why: "own" }, ...all]
          : all.map((issue) => (isIt(issue) ? { ...issue, ...now, ref: issue.ref } : issue)),
      );
    }
  });

  return Mine.of({
    pulls: pullsInMine,
    lookAtPulls,
    issues: issuesInMine,
    lookAtIssues,
    shown: shownInMine,
    note,
    changed,
  });
});

export const MineLive = Layer.effect(Mine, makeMine());
