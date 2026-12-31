import { useView } from "@loft/plugin/client/view";
import * as Plural from "@loft/utils/Plural";
import * as Schema from "effect/Schema";

import { MergeMethod, mergesToo, shortNameOf } from "../contract/Forge.ts";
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

/** What else is merged with it, for who is about to confirm it. */
export function useMergesToo(pull: Pull): string | undefined {
  const { forge } = useForgeOf(pull.ref);
  return mergesToo(pull, (ref) => shortNameOf(ref, forge));
}
export const QUEUED = "In the merge queue";

/** What comes onto the other branch with it. */
export const comesOf = ({ commits }: Pull, method: MergeMethod): string => {
  const all =
    commits === null ? "All commits" : commits === 1 ? "The commit" : `All ${Plural.count(commits, "commit")}`;
  return method === "squash" ? "One commit" : method === "merge" ? `${all}, plus a merge commit` : `${all}, rebased`;
};
