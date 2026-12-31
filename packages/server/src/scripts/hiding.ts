import { secretIn } from "@loft/domain/OwnTool";
import * as Schema from "effect/Schema";

import { calledIn } from "./scriptCalls.ts";
import type { CallAnswer, MadeCall } from "./ScriptVm.ts";

const isList = Schema.is(Schema.Array(Schema.Json));
const isFields = Schema.is(Schema.Record(Schema.String, Schema.Json));

/** Makes what puts stars in the place of these, however they are written. */
export type MaskOf = (secrets: ReadonlyArray<string>) => (text: string) => string;

/**
 * Hides what a script has handed over to be kept as a secret, in all that is written down and shown of the script: it
 * came from the answer of another call, and may be in what the script says. The script itself goes on with the real one.
 */
export const makeHiding = (maskOf: MaskOf) => {
  const secrets = new Set<string>();
  let text = maskOf([]);
  const json = (value: Schema.Json): Schema.Json => {
    if (typeof value === "string") {
      return text(value);
    }
    if (isList(value)) {
      return value.map(json);
    }
    return isFields(value)
      ? Object.fromEntries(Object.entries(value).map(([name, one]) => [text(name), json(one)]))
      : value;
  };
  const all = (value: Schema.Json) => (secrets.size === 0 ? value : json(value));
  return {
    /** Hides those of these calls too from now on, and answers whether there are any that were not hidden before. */
    learn: (calls: ReadonlyArray<MadeCall>): boolean => {
      const before = secrets.size;
      for (const call of calls) {
        const { name, input } = calledIn(call);
        const secret = secretIn(name, input);
        if (secret !== undefined) {
          secrets.add(secret);
        }
      }
      if (secrets.size === before) {
        return false;
      }
      text = maskOf([...secrets]);
      return true;
    },
    isOn: (): boolean => secrets.size > 0,
    text: (said: string): string => text(said),
    json: all,
    call: (call: MadeCall): MadeCall => ({ ...call, input: all(call.input) }),
    answer: (answer: CallAnswer): CallAnswer => ({ ...answer, value: all(answer.value) }),
  };
};
export type Hiding = ReturnType<typeof makeHiding>;
