import { SearchRpcs } from "@loft/domain/SearchRpcs";
import * as Effect from "effect/Effect";

import { Threads } from "../threads/Threads.ts";
import { CallNotes } from "./CallNotes.ts";
import { Search } from "./Search.ts";

export const searchRpcs = SearchRpcs.toLayer(
  Effect.gen(function* () {
    const search = yield* Search;
    const threads = yield* Threads;
    const notes = yield* CallNotes;
    return SearchRpcs.of({
      "search.find": (wanted) => search.find(wanted),
      "search.inThread": ({ threadId, words }) =>
        Effect.gen(function* () {
          yield* threads.meta(threadId);
          return yield* search.inThread(threadId, words, { notes: yield* notes.ofThread(threadId) });
        }),
    });
  }),
);
