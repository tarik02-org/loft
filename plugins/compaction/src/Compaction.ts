import { settingsParts } from "@loft/domain/SettingsPart";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const ID = "compaction";
export const NAME = "Compaction";
export const DESCRIPTION = "Compacts long inactive threads when that costs less than reading them again later.";

/** When a thread that rests is summed up. */
const When = Schema.Literals(["before-the-end", "on-return", "never"]);
type When = typeof When.Type;
export const WHEN = `${ID}/when`;
export const TIMES = [
  { value: "before-the-end", name: "Before the cache ends" },
  { value: "on-return", name: "When you come back" },
  { value: "never", name: "Never" },
] as const satisfies ReadonlyArray<{ readonly value: When; readonly name: string }>;

/** From how many tokens on. */
export const FROM = `${ID}/from`;
export const SIZES = [100_000, 200_000, 400_000] as const;

const decodeWhen = Schema.decodeUnknownOption(When);
const decodeFrom = Schema.decodeUnknownOption(Schema.Finite);
export const whenIn = (said: unknown): When => Option.getOrElse(decodeWhen(said), () => TIMES[0].value);
export const fromIn = (said: unknown): number => Option.getOrElse(decodeFrom(said), () => SIZES[0]);

export const PARTS = settingsParts({
  compaction: { title: "Compaction", words: "summary sum up compact cache context" },
  compactionWhen: { title: "Inactive threads", words: "summary compact cache break idle cost provider" },
  compactionFrom: { title: "From", words: "compaction summary tokens size" },
});
