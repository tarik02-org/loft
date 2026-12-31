// @module-tag database
import { DraftKind } from "@loft/domain/Draft";
import { expect, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { DraftStore } from "../src/drafts/DraftStore.ts";
import { DraftStoreLive } from "../src/drafts/DraftStoreLive.ts";
import { AttachmentStore } from "../src/files/AttachmentStore.ts";
import { AttachmentStoreLive } from "../src/files/AttachmentStoreLive.ts";
import { DraftGround, draftStoreContract, newDraft } from "./support/contracts/draftStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const Ground = Layer.succeed(DraftGround, { daysLater: (days) => TestClock.adjust(Duration.days(days)) });
const Stored = Layer.provideMerge(Layer.mergeAll(DraftStoreLive, AttachmentStoreLive, Ground), MigratedDatabase);

draftStoreContract(Stored);

layer(Stored)("the table of drafts", (it) => {
  it.effect("has the files of a draft be there for as long as it may be taken back", () =>
    Effect.gen(function* () {
      const [store, files, { daysLater }] = [yield* DraftStore, yield* AttachmentStore, yield* DraftGround];
      const about = {
        mimeType: "text/plain",
        size: 1,
        projectId: null,
        by: undefined,
        held: { _tag: "Gone" },
      } as const;
      const [file, unsent] = [
        yield* files.add({ ...about, name: "log.txt" }),
        yield* files.add({ ...about, name: "nowhere.txt" }),
      ];
      const there = Effect.gen(function* () {
        yield* store.forgetRemoved(Duration.days(30));
        yield* files.removeUnsent(Duration.days(1));
        return (yield* files.some([file, unsent])).map(({ name }) => name);
      });
      const id = newDraft();
      yield* store.put({ id, kind: DraftKind.make("thread"), value: JSON.stringify({ files: [file] }), others: null });
      yield* daysLater(100);
      const during = yield* there;
      yield* store.remove(id);
      yield* daysLater(29);
      const removed = yield* there;
      yield* daysLater(2);
      expect([during, removed, yield* there]).toEqual([["log.txt"], ["log.txt"], []]);
    }),
  );
});
