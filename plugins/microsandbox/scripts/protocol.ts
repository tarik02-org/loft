import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as JsonSchema from "effect/JsonSchema";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as RpcSchema from "effect/rpc/RpcSchema";

import { ProgramRpcs } from "../src/ProgramRpcs.ts";
import { fileOf, RUNTIME, TARGETS } from "../src/Runtime.ts";

// Writes down for Cargo what Loft asks of Loft Microsandbox, to make its types of, and which files of microsandbox it gets
// from Loft: `pnpm protocol`. `pnpm check` looks whether both are as they are now.

const at = (name: string) => new URL(`../../../crates/microsandbox/${name}`, import.meta.url).pathname;

class ProtocolOutdated extends Schema.TaggedError<ProtocolOutdated>()("ProtocolOutdated", {}) {
  override get message(): string {
    return "What crates/microsandbox has of ProgramRpcs or Runtime is older. Write it anew: pnpm protocol";
  }
}

/**
 * A property for each call, with its parameters, what it answers or each item of its stream, and its error.
 * `OpenRpc.fromRpcGroup` leaves out the errors of calls that are no streams.
 */
const calls = Object.fromEntries(
  Array.from(ProgramRpcs.requests.values(), ({ _tag, payloadSchema: params, successSchema: success, errorSchema }) => [
    _tag,
    RpcSchema.isStreamSchema(success)
      ? Schema.Struct({ params, item: success.success, error: success.error })
      : Schema.Struct({ params, success, error: errorSchema }),
  ]),
);
const { schema, definitions } = JsonSchema.toDocumentDraft07(Schema.toJsonSchemaDocument(Schema.Struct(calls)));
// It says of each object that it may have more. That is so without it, and with it `typify` knows no tagged unions.
const known = (key: string, value: unknown) => (key === "additionalProperties" ? undefined : value);
// oxlint-disable-next-line effecttsgo/global-json -- a schema writes it in one line, where nobody sees what changed
const document = `${JSON.stringify({ ...schema, definitions }, known, 2)}\n`;

const runtime = {
  version: RUNTIME.version,
  files: Object.fromEntries(
    TARGETS.map((target) => [target, { name: fileOf(RUNTIME, target), sha256: RUNTIME.sha256[target] }]),
  ),
};
const documents = [
  [at("protocol.json"), document],
  // oxlint-disable-next-line effecttsgo/global-json -- as above
  [at("runtime.json"), `${JSON.stringify(runtime, null, 2)}\n`],
] as const;

const isCheck = Flag.Boolean("check").pipe(
  Flag.withDescription("Write nothing, and fail if it is not as it is now"),
  Flag.withDefault(false),
);

Command.make("protocol", { isCheck }, ({ isCheck: onlyLook }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    for (const [file, wanted] of documents) {
      if (!onlyLook) {
        yield* fs.writeFileString(file, wanted);
      } else if ((yield* Effect.orElseSucceed(fs.readFileString(file), () => "")) !== wanted) {
        return yield* new ProtocolOutdated();
      }
    }
    return undefined;
  }),
).pipe(Command.run({ version: "0.0.0" }), Effect.provide(NodeServices.layer), NodeRuntime.runMain);
