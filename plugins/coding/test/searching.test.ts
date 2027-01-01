import { PluginId } from "@loft/domain/Plugin";
import { ThreadId } from "@loft/domain/Thread";
import type { Source } from "@loft/plugin-automation/contract/Sources";
import { Caller } from "@loft/plugin/server/Caller";
import { afterEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import type { Found } from "../src/contract/Adapters.ts";
import { FORGE_ADDRESS, aPull, inSearch, pulls, resetForge } from "../src/testing/fakeForge.ts";
import { makeCoding } from "./codingHost.ts";

afterEach(resetForge);

const found = (id: string, number: number, more: Partial<Found> = {}): Found => ({
  id,
  kind: "pull",
  repository: "acme/app",
  number,
  url: `${FORGE_ADDRESS}/acme/app/pull/${number}`,
  title: `Change ${number}`,
  author: { login: "bob", name: null, avatarUrl: null, isBot: false },
  labels: [{ name: "bug", color: null }],
  ...more,
});
const searchOf = (all: ReadonlyArray<Source>) => Effect.fromNullishOr(all[0]);

it.effect("looks at a search with the account that was meant, and tells of each what a list has", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread, account } = yield* coding.working();
    const source = yield* Effect.flatMap(coding.sources, searchOf);
    inSearch.set("label:bug", [found("id-7", 7), found("id-8", 8)]);
    const { id: threadId, projectId } = thread;
    const wanted = yield* source
      .read({ search: "label:bug" })
      .pipe(Effect.provideService(Caller, { threadId, projectId, isSubagent: false }));
    const things = yield* source.look(wanted, projectId);
    expect(wanted).toEqual({ accountId: account.id, query: "label:bug" });
    expect(yield* source.describe(wanted)).toBe("label:bug (loft on forge.example)");
    expect(yield* source.wants).toContain("Fake (Search): `label:bug`");
    expect(things.map(({ id }) => id)).toEqual(["forge.example pull id-7", "forge.example pull id-8"]);
    expect(things[0]?.about).toEqual({
      "pull request": "acme/app#7",
      url: `${FORGE_ADDRESS}/acme/app/pull/7`,
      title: "Change 7",
      by: "bob",
      labels: ["bug"],
    });
  }),
);

it.effect("links the thread that works on what came in, and knows a moved one again", () =>
  Effect.gen(function* () {
    pulls.set(7, aPull(7));
    const coding = yield* makeCoding();
    const { thread, account } = yield* coding.working();
    const source = yield* Effect.flatMap(coding.sources, searchOf);
    const wanted = { accountId: account.id, query: "label:bug" };
    inSearch.set("label:bug", [found("id-7", 7)]);
    const [before] = yield* source.look(wanted, thread.projectId);
    yield* before?.begun(thread.id) ?? Effect.void;
    // One that is not there any more is nothing to fail for.
    yield* before?.begun(ThreadId.make(crypto.randomUUID())) ?? Effect.void;
    inSearch.set("label:bug", [found("id-7", 3, { repository: "sea/waves" })]);
    const [after] = yield* source.look(wanted, thread.projectId);
    expect(yield* coding.links.ofThread(thread.id)).toMatchObject([{ ref: { repository: "acme/app", number: 7 } }]);
    expect(after?.id).toBe(before?.id);
  }),
);

it.effect("says why it cannot look: the words of the host, or that the account is not for the project", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread, account } = yield* coding.working();
    const elsewhere = yield* coding.thread();
    const source = yield* Effect.flatMap(coding.sources, searchOf);
    const wanted = { accountId: account.id, query: "nonsense" };
    const refused = yield* Effect.flip(source.look(wanted, thread.projectId));
    const away = yield* Effect.flip(source.look(wanted, elsewhere.projectId));
    const gone = yield* Effect.flip(source.look({ ...wanted, accountId: "none" }, thread.projectId));
    expect(refused).toMatchObject({ reason: { _tag: "Invalid" }, detail: '"nonsense" is no search' });
    expect(away.detail).toBe("loft on forge.example is not for this project now");
    expect(gone.detail).toBe("The account that searches was removed");
  }),
);

it.effect("searches with an account that no thread has brought in yet, as most of them are", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread, account } = yield* coding.working();
    const source = yield* Effect.flatMap(coding.sources, searchOf);
    const instance = { kind: PluginId.make("fake"), name: account.name, row: account.id, isMain: false };
    yield* coding.equip(thread.projectId, { ...instance, isOnlyReachable: true });
    inSearch.set("label:bug", [found("id-7", 7)]);
    expect(yield* source.look({ accountId: account.id, query: "label:bug" }, thread.projectId)).toHaveLength(1);
  }),
);
