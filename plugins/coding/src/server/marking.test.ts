import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { Accounts } from "../contract/Accounts.ts";
import type { PullRequests } from "../contract/Adapters.ts";
import { AccountId, ForgeProblem } from "../contract/Forge.ts";
import type { PullFile } from "../contract/Forge.ts";
import { adapter } from "../testing/fakeForge.ts";
import { makeMarking } from "./marking.ts";

const host = { address: "https://forge.example", token: Redacted.make("token"), username: null };
const at = (name: string) => ({ accountId: AccountId.make(name), repository: "acme/app" });
const files: ReadonlyArray<PullFile> = ["src/made.ts", "src/read.ts", "yarn.lock"].map((path) => ({
  path,
  from: null,
  kind: "Modified",
  added: 1,
  removed: 0,
  patch: null,
  before: "ba5e",
}));

/** Marks files with a host that has this at one commit. */
const markingWith = Effect.fnUntraced(function* (file: PullRequests["file"]) {
  const asked: Array<string> = [];
  const { code } = adapter;
  const marked = yield* makeMarking().pipe(
    Effect.provide(
      Layer.mock(Accounts, {
        askCode: (id, use) =>
          code === undefined
            ? Effect.die("It has no code")
            : use(
                {
                  ...code,
                  file: (wanted) => {
                    asked.push(`${id} ${wanted.path}@${wanted.commit}`);
                    return file(wanted);
                  },
                },
                host,
              ),
      }),
    ),
  );
  return {
    asked,
    folds: (...of: Parameters<typeof marked>) => Effect.map(marked(...of), (all) => all.map((one) => one.folds)),
  };
});
const problem = (_tag: "Missing" | "Unavailable") => Effect.fail(new ForgeProblem({ reason: { _tag }, detail: "No" }));

it.effect("folds by what the repository said before the change, and asks for that once and for each account", () =>
  Effect.gen(function* () {
    const { asked, folds } = yield* markingWith(({ commit }) =>
      Effect.succeed({
        _tag: "Text",
        text: commit === "ba5e" ? "src/made.ts linguist-generated" : "* linguist-generated",
      }),
    );
    expect(yield* folds(at("ann"), files)).toEqual(["generated", undefined, "generated"]);
    yield* folds(at("ann"), files);
    yield* folds(at("bob"), files);
    expect(asked).toEqual(["ann .gitattributes@ba5e", "bob .gitattributes@ba5e"]);
  }),
);

it.effect("keeps what the host says, and shows the changes where there are no attributes or nobody can read them", () =>
  Effect.gen(function* () {
    const unknown = files.map(({ before: _before, ...file }) => file);
    const byHost = files.map((file) => ({ ...file, folds: "generated" as const }));
    const none = yield* markingWith(() => problem("Missing"));
    const broken = yield* markingWith(() => problem("Unavailable"));
    expect(yield* none.folds(at("ann"), files)).toEqual([undefined, undefined, "generated"]);
    expect(yield* none.folds(at("ann"), byHost)).toEqual(["generated", "generated", "generated"]);
    expect(yield* none.folds(at("ann"), unknown)).toEqual([undefined, undefined, "generated"]);
    expect(none.asked).toHaveLength(1);
    yield* broken.folds(at("ann"), files);
    expect(yield* broken.folds(at("ann"), files)).toEqual([undefined, undefined, "generated"]);
    // It may answer the next time.
    expect(broken.asked).toHaveLength(2);
  }),
);
