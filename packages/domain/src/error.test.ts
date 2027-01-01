import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { NotFound, Rejected } from "./error.ts";
import { FileProblem } from "./WorkspaceFile.ts";

const decodeRejected = Schema.decodeUnknownSync(Rejected);
const encodeRejected = Schema.encodeSync(Rejected);
const decodeFileProblem = Schema.decodeUnknownEffect(FileProblem);
const encodeFileProblem = Schema.encodeEffect(FileProblem);
const decodeNotFound = Schema.decodeUnknownSync(NotFound);
const encodeNotFound = Schema.encodeSync(NotFound);

const ifAbsent = (error: FileProblem) =>
  Effect.catchReason(Effect.fail(error), "FileProblem", "ENOENT", () => Effect.succeed(false));

it("keeps the rejection reason a string on the wire", () => {
  const wire = { _tag: "Rejected", reason: "InUse", detail: "Still running" };
  const decoded = decodeRejected(wire);
  expect(decoded.reason).toEqual({ _tag: "InUse" });
  expect(encodeRejected(decoded)).toEqual(wire);
});

it.effect("handles only the requested file code and leaves the other failure untouched", () =>
  Effect.gen(function* () {
    const missing = { _tag: "FileProblem", code: "ENOENT", path: "/a" };
    const file = yield* decodeFileProblem(missing);
    expect(yield* encodeFileProblem(file)).toEqual(missing);
    expect(yield* ifAbsent(file)).toBe(false);
    const full = new FileProblem({ code: "ENOSPC", path: "/a" });
    expect(yield* Effect.flip(ifAbsent(full))).toBe(full);
  }),
);

it("keeps the missing entity on the wire", () => {
  const wire = { _tag: "NotFound", entity: "Request", id: "one" };
  const decoded = decodeNotFound(wire);
  expect(decoded.reason._tag).toBe("Request");
  expect(encodeNotFound(decoded)).toEqual(wire);
});
