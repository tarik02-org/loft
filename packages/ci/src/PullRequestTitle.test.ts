import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as PullRequestTitle from "./PullRequestTitle.ts";

for (const title of [
  "make changed files subtle and clickable",
  "show terminal colors in command cards without sending escapes to models",
  "edit problems, keep comments and link issues and pull requests",
  "show the URL scheme https: in links",
  `show ${"a".repeat(95)}`,
  `show ${"🌳".repeat(95)}`,
]) {
  it.effect(`accepts '${title}'`, () => PullRequestTitle.check(title));
}

for (const title of [
  `show ${"a".repeat(96)}`,
  "feat(web): make changed files subtle",
  "fix: something",
  "chore: update packages",
  "refactor(scope)!: change the API",
  "Fix: something",
  "ci,plugin: deduplicate builds",
  "Remove legacy server paths",
  "make changed files subtle.",
  "WIP: something",
  "[WIP] something",
  "wip something",
  "1 change",
  "--help",
  "",
]) {
  it.effect(`rejects '${title}'`, () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(PullRequestTitle.check(title));
      expect(error.message).toContain(title);
      expect(error.message).toContain("make changed files subtle and clickable");
    }),
  );
}
