import { hideEvident } from "@loft/domain/evidentSecret";
import * as Context from "effect/Context";
import * as Redacted from "effect/Redacted";

import { makeTextMask } from "./mask.ts";

/** What a header or an address carries, whoever's it is: the name of it stays. */
const CARRIED =
  /(\bauthorization["']?\s*[:=]\s*["']?(?:(?:basic|bearer)\s+)?|\bbearer\s+|\b(?:cookie|x-api-key)["']?\s*[:=]\s*["']?|[?&#][\w-]*(?:token|key|secret|password|code|signature|setup)=)[^\s"'&]+/gi;

const makeKnownSecrets = () => {
  /** By what each is of, so that a newer one takes the place of the one before. */
  const all = new Map<string, ReadonlyArray<string>>();
  let mask = makeTextMask([]);
  const forAgent = (text: string) => hideEvident(mask(text));
  return {
    /** Has these hidden from now on, as what `of` has. */
    know: (of: string, secrets: Iterable<unknown>): void => {
      const values = [...secrets].filter(Redacted.isRedacted).map((one) => String(Redacted.value(one)));
      const previous = all.get(of) ?? [];
      if (values.length !== previous.length || values.some((value, i) => value !== previous[i])) {
        if (values.length === 0) {
          all.delete(of);
        } else {
          all.set(of, values);
        }
        mask = makeTextMask([...all.values()].flat());
      }
    },
    forAgent,
    /** For what is told outside of Loft's own pages: logs, and what is exported. */
    hide: (text: string): string => forAgent(text).replaceAll(CARRIED, "$1***"),
  };
};

/** The secrets that this process has opened. They are the same for all that runs in it. */
export const KnownSecrets = Context.Reference<ReturnType<typeof makeKnownSecrets>>(
  "@loft/server/secrets/KnownSecrets",
  { defaultValue: makeKnownSecrets },
);
