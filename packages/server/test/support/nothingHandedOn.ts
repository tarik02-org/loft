import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Places } from "../../src/agent/Places.ts";
import { Attachments } from "../../src/files/Attachments.ts";
import { References } from "../../src/references/References.ts";
import { Forwards } from "../../src/threads/Forwards.ts";

/** What tools need to hand something on, for tests of what else they do. */
export const nothingHandedOn = Layer.mergeAll(
  Layer.mock(Attachments, { claim: () => Effect.succeed([]) }),
  Layer.mock(Forwards, {
    look: () => Effect.succeed({ lines: [], citations: [], attachments: [], captures: [] }),
  }),
  Layer.mock(Places, {}),
  Layer.mock(References, {}),
);
