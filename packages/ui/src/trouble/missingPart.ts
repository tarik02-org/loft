import * as Schema from "effect/Schema";

import type { TroubleProps } from "#/trouble/Trouble.tsx";

/** What browsers and Vite say when a file of the app is not there. No two say the same. */
const SAID =
  /dynamically imported module|importing a module script failed|unable to preload css|failed to load module script/i;

/** That one of `later.ts` did not come. */
export class PartMissing extends Schema.TaggedError<PartMissing>()("PartMissing", { cause: Schema.Defect() }) {
  override get message(): string {
    return "A part of the app could not be loaded";
  }
}

const isPartMissing = Schema.is(PartMissing);

/** Whether a part of the app could not be loaded. Trying again does not help: browsers may keep the answer. */
export const isMissingPart = (error: unknown): boolean =>
  isPartMissing(error) || (error instanceof Error && SAID.test(error.message));

/** With a connection, the server most likely has files of another version, but nobody knows here. */
export const whyMissing = (): Pick<TroubleProps, "kind" | "says"> =>
  navigator.onLine ? { kind: "outdated", says: "Couldn't load this" } : { kind: "offline" };
