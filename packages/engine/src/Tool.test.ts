import { CallId } from "@loft/domain/CallId";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import * as Tool from "./Tool.ts";

const parametersOf = <Input, Encoded>(input: Schema.Codec<Input, Encoded>) =>
  Tool.make({ name: "t", description: "", input, run: () => Effect.succeed("") }).parameters;

it("describes the arguments as an object, also when there are none", () => {
  // Some providers refuse every tool of a request in which one has another schema.
  expect(parametersOf(Schema.Struct({}))).toEqual({ type: "object", properties: {} });
  expect(parametersOf(Schema.Struct({ path: Schema.String }))).toMatchObject({
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
  });
});

const workflows = Tool.make({
  name: "run_workflow",
  description: "",
  input: Schema.Struct({
    workflow: Schema.String,
    ref: Schema.optionalKey(Schema.String),
    files: Schema.optionalKey(Schema.Array(Schema.Struct({ at: Schema.optionalKey(Schema.String) }))),
  }),
  run: () => Effect.succeed("ran"),
});

it.effect.each([
  {
    what: "beside the others",
    input: { workflow: "ci.yml", branch: "cua" },
    has: "workflow, ref, files",
    at: '["branch"]',
  },
  { what: "within one", input: { workflow: "ci.yml", files: [{ path: "a" }] }, has: "at", at: '["files"][0]["path"]' },
])("refuses an argument that it doesn't have, $what, and names those that it has", ({ input, has, at }) =>
  Effect.gen(function* () {
    const call = { callId: CallId.make("one"), inScript: true, output: () => {}, resumes: () => false };
    const { message } = yield* Effect.flip(workflows.run(input, call));
    expect(message).toBe(`Invalid arguments: Unknown argument. There are: ${has}\n  at ${at}`);
  }),
);
