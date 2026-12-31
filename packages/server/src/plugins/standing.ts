import { Standing } from "@loft/plugin/server/Standing";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { jsonOfMark, Mark, restored } from "../history/Mark.ts";

const decodeStanding = Schema.decodeEffect(Standing);
const decodeMark = Schema.decodeEffect(Schema.NullOr(Schema.fromJsonString(Mark)));

/** A mark as a plugin has it. What it does with that later is not of this turn, so nobody's limit is off there. */
export const standingOf = (mark: Mark | null): Effect.Effect<Standing> =>
  Effect.orDie(Effect.flatMap(jsonOfMark(restored(mark)), (text) => decodeStanding(text)));

/** The other way round. One that cannot be read is a defect: it must never turn into none. */
export const markOf = (standing: Standing): Effect.Effect<Mark | null> => Effect.orDie(decodeMark(standing));
