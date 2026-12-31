import type { Chosen } from "@loft/domain/Theme";
import { createContext, useContext } from "react";

import { useChosen } from "#/appearance/appearance.ts";

/** How questions of agents look, and what was said to them. */
export type AsksLook = Pick<Chosen, "questions" | "answeredQuestions">;

/** Set in a picture, which shows a choice only once somebody has seen how it is without. */
export const AsksLookContext = createContext<AsksLook | undefined>(undefined);
export function useAsksLook(): AsksLook {
  const chosen = useChosen();
  return useContext(AsksLookContext) ?? chosen;
}
