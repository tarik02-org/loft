import { useView } from "@loft/plugin/client/view";
import * as Plural from "@loft/utils/Plural";
import * as Schema from "effect/Schema";

import { MergeMethod, mergedWith, mergesToo, shortNameOf } from "../contract/Forge.ts";
import type { Pull } from "../contract/Forge.ts";
import { useForgeOf } from "./coding.ts";

export const METHODS: Readonly<Record<MergeMethod, string>> = {
  squash: "Squash and merge",
  merge: "Merge",
  rebase: "Rebase and merge",
};

const ChosenMethod = Schema.NullOr(MergeMethod);

/** How it is merged: as was chosen the last time, if the repository still allows that. */
export function useMethod({ methods }: Pick<Pull, "methods">) {
  const [chosen, setChosen] = useView("merge", ChosenMethod, null);
  return [methods.find((one) => one === chosen) ?? methods[0] ?? "merge", setChosen] as const;
}

/** How many open pull requests merge together with this one, or `undefined` when it merges alone. */
export const stackTotalOf = ({ ref, stack }: Pick<Pull, "ref" | "stack">): number | undefined => {
  const others = mergedWith(ref.number, stack).length;
  return others > 0 ? others + 1 : undefined;
};

/** The trigger label for a merge sheet. */
export const mergeTriggerLabel = (pull: Pick<Pull, "ref" | "stack">): string => {
  const total = stackTotalOf(pull);
  return total === undefined ? "Merge…" : `Merge stack (${total})…`;
};

/** The heading for a merge sheet. */
export const mergeSheetHeading = (pull: Pick<Pull, "ref" | "base" | "stack">): string => {
  const { base } = pull.stack ?? pull;
  const total = stackTotalOf(pull);
  return total === undefined ? `Merge into ${base}` : `Merge stack (${total}) into ${base}`;
};

/** The confirmation button label inside a merge sheet. */
export const mergeConfirmLabel = (pull: Pick<Pull, "ref" | "stack">, method: MergeMethod): string => {
  const total = stackTotalOf(pull);
  return total === undefined ? METHODS[method] : `${METHODS[method]} stack (${total})`;
};

/** What else is merged with it, for who is about to confirm it. */
export function useMergesToo(pull: Pull): string | undefined {
  const { forge } = useForgeOf(pull.ref);
  return mergesToo(pull, (ref) => shortNameOf(ref, forge));
}

/** That its host may refuse, for who is about to merge. */
export function useGuess({ ref, areMethodsGuessed = false }: Pick<Pull, "ref" | "areMethodsGuessed">) {
  const { forge } = useForgeOf(ref);
  return areMethodsGuessed
    ? `${forge?.name ?? "Its host"} doesn't tell Loft all the rules for a merge, so it may refuse`
    : undefined;
}

export const QUEUED = "In the merge queue";

/** What comes onto the other branch with it. */
export const comesOf = ({ commits }: Pull, method: MergeMethod): string => {
  const all =
    commits === null ? "All commits" : commits === 1 ? "The commit" : `All ${Plural.count(commits, "commit")}`;
  return method === "squash" ? "One commit" : method === "merge" ? `${all}, plus a merge commit` : `${all}, rebased`;
};
