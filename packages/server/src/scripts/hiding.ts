import { secretIn } from "@loft/domain/OwnTool";
import * as Redacted from "effect/Redacted";
import * as JsonText from "@loft/utils/JsonText";

import { makeTextMask } from "../secrets/mask.ts";
import { calledIn } from "./scriptCalls.ts";
import type { MadeCall } from "./ScriptVm.ts";

/** What can leave this script. Learn even a refused save, and learn again from the journal on replay. */
export const makeHiding = (
  hide: (text: string) => string,
  register?: (values: ReadonlyArray<Redacted.Redacted<string>>) => void,
) => {
  const secrets = new Set<string>();
  let mask = makeTextMask([]);
  const text = (said: string) => hide(mask(said));
  return {
    learn: (calls: ReadonlyArray<MadeCall>): void => {
      const before = secrets.size;
      for (const call of calls) {
        const { name, input } = calledIn(call);
        const secret = secretIn(name, input);
        if (secret !== undefined) {
          secrets.add(secret);
        }
      }
      if (secrets.size !== before) {
        const values = [...secrets];
        register?.(values.map((value) => Redacted.make(value)));
        const short = values
          .filter((value) => value.length < 4)
          .flatMap((value) => [JsonText.of(value).slice(1, -1), value]);
        const long = makeTextMask(values);
        mask = (said) => short.reduce((left, value) => left.replaceAll(value, "***"), long(said));
      }
    },
    text,
  };
};
export type Hiding = ReturnType<typeof makeHiding>;
