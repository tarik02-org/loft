import { CallId } from "@loft/domain/CallId";
import type { CallStatus } from "@loft/plugin/client/Calls";
import type * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { CALLS } from "../src/client/calls.ts";

const call = (name: string, given: Schema.JsonObject, status: CallStatus = "done") =>
  CALLS.labels[name]?.({ call: { callId: CallId.make("c"), name, arguments: given }, status });

it("says in words what an agent did with its memory", () => {
  const works = [
    call("memory_search", { query: "test  database" }),
    call("memory_search", {}),
    call("memory_get", { names: ["test-db"] }),
    call("memory_get", { names: ["a", "b"] }, "running"),
    call("memory_save", { name: "test-db", body: "…" }),
    call("memory_save", { name: "test-db", body: "…" }, "failed"),
    call("memory_save", { id: "1", version: 2, body: "…" }),
    call("memory_apply", { message: "Merge two about tests", changes: [] }),
    call("memory_delete", { id: "1", version: 2 }, "running"),
  ];
  expect(works).toEqual([
    "Looked in its memory for: test database",
    "Looked through its memory",
    "Read the memory test-db",
    "Reading the memories a, b",
    "Remembered test-db",
    "Didn't remember test-db",
    "Changed the memory",
    "Changed its memory: Merge two about tests",
    "Asking to delete a memory",
  ]);
  expect([1, 2].map(CALLS.together)).toEqual(["Used its memory", "Used its memory 2 times"]);
});
