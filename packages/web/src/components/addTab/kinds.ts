import type { Kind, Offered } from "#/components/addTab/choices.ts";
import type { Source } from "#/components/addTab/Asked.tsx";

/** Those that commands open the menu with. */
export const SETTLED = "settled";
export const FILES = "files";
export const TERMINAL = "terminal";

/** A kind with what there is of it: one alone stands for its kind, and without any there is none. */
export function oneOrAll(kind: Omit<Kind, "choices" | "run">, choices: ReadonlyArray<Offered>): ReadonlyArray<Source> {
  const [only] = choices;
  return only === undefined
    ? []
    : [
        {
          ...kind,
          ...(choices.length === 1 ? { title: only.title, detail: only.detail } : {}),
          choices,
          run: only.run,
        },
      ];
}
