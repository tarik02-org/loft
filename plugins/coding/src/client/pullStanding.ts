import type { MyPull } from "../contract/Forge.ts";

interface Standing {
  readonly says: string;
  /** `open` is what somebody waits for. */
  readonly tone: "bad" | "good" | "open" | "plain";
}

export const isReady = ({ state, merging, checked }: Pick<MyPull, "state" | "merging" | "checked">) =>
  state === "open" && merging === "possible" && checked === "passing";

/** In few words, how one of them stands: what one has to act on before what is well. Nothing where there is no more to say. */
export function standingOf(pull: MyPull): Standing | undefined {
  const { state, merging, checked, why } = pull;

  if (why === "asked") {
    return { says: "Review requested", tone: "open" };
  }
  if (merging === "conflicts") {
    return { says: "Conflicts", tone: "bad" };
  }
  if (checked === "failing") {
    return { says: "Checks failed", tone: "bad" };
  }
  if (state === "draft") {
    return { says: "Draft", tone: "plain" };
  }
  if (checked === "pending") {
    return { says: "Checks running", tone: "plain" };
  }
  return isReady(pull) ? { says: "Ready to merge", tone: "good" } : undefined;
}
