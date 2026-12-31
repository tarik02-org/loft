import { secretIn } from "@loft/domain/OwnTool";
import { isSecretHandle } from "@loft/domain/SecretHandle";
import * as JsonText from "@loft/utils/JsonText";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

const isJson = Schema.is(Schema.Json);
const isObject = Schema.is(Schema.JsonObject);

/** With the names in one order, as an agent may give them in another one when it calls again. */
const ordered = (value: Schema.Json): Schema.Json =>
  Array.isArray(value)
    ? value.map(ordered)
    : isObject(value)
      ? Object.fromEntries(
          Object.entries(value)
            .toSorted(([one], [other]) => (one < other ? -1 : 1))
            .map(([name, one]) => [name, ordered(one)]),
        )
      : value;

/** What an agent only says of a command, and what is another text each time. */
const withoutWords = (name: string, input: Schema.Json): Schema.Json => {
  if (name !== "bash" || !isObject(input)) {
    return input;
  }
  return Struct.omit(input, ["description"]);
};

/**
 * All that a call is made with, as a hash. A person is not shown all of it, such as what is written into a file, so a yes
 * of theirs that waits for the call to be made again has to be tied to that. None for one that hands over a secret.
 */
export const markOf = Effect.fnUntraced(function* (name: string, input: unknown) {
  if (!isJson(input) || secretIn(name, input) !== undefined) {
    return undefined;
  }
  // Recapturing it on a later call would give a different handle and could never match this approval.
  if (
    isObject(input) &&
    ((name === "save_credential" && isSecretHandle(input["secret"])) ||
      (name === "bash" && isObject(input["credentials"]) && Object.values(input["credentials"]).some(isSecretHandle)))
  ) {
    return undefined;
  }
  const digest = yield* Digest.Digest;
  const text = JsonText.of([name, ordered(withoutWords(name, input))]);
  return yield* Effect.orDie(digest.digestHex(Digest.sha256, new TextEncoder().encode(text)));
});

/** That of the call which something is done for. */
export const CallMark = Context.Reference<Effect.Effect<string | undefined>>("@loft/server/access/CallMark", {
  defaultValue: () => Effect.undefined,
});
