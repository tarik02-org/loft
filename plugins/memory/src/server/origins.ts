import { evidentSecret } from "@loft/domain/evidentSecret";
import type { Quoted } from "@loft/plugin/server/Threads";
import * as Excerpt from "@loft/utils/Excerpt";

import { LONGEST_ORIGIN } from "../Memory.ts";
import type { Origin } from "../Memory.ts";

/**
 * A reason as it is kept. A message may have a secret in it, of which only the place is kept then: what agents write of
 * it was refused already.
 */
export const keptOrigin = (text: string, quoted: Quoted | undefined): Origin =>
  quoted === undefined
    ? { text, reference: null, isQuoted: false }
    : {
        text,
        reference: {
          ...quoted.reference,
          words:
            evidentSecret(quoted.reference.words) === undefined
              ? Excerpt.start(quoted.reference.words, LONGEST_ORIGIN)
              : "",
        },
        isQuoted: quoted.isQuoted,
      };
