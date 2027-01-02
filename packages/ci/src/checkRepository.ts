import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as Changesets from "./Changesets.ts";
import * as Documents from "./Documents.ts";
import * as Release from "./Release.ts";
import * as Workflows from "./Workflows.ts";
import * as Older from "./services/Older.ts";

// A part of `pnpm check`, and a program of its own: it needs nothing of the others and is there at once.

class RepositoryWrong extends Schema.TaggedError<RepositoryWrong>()("RepositoryWrong", {
  wrong: Schema.Array(Schema.String),
}) {
  override get message(): string {
    return `Mend these first:\n${this.wrong.join("\n")}`;
  }
}

const ROOT = new URL("../../..", import.meta.url).pathname;

const versioned = Release.VERSIONED.map((one) => one.package);

Effect.all([Documents.check(ROOT), Workflows.check(ROOT), Changesets.check(ROOT, versioned), Older.check(ROOT)], {
  concurrency: 4,
}).pipe(
  Effect.map((all) => all.flat()),
  Effect.flatMap((wrong) => (wrong.length === 0 ? Effect.void : Effect.fail(new RepositoryWrong({ wrong })))),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
