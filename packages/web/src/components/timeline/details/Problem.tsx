import { cn } from "@loft/ui/utils";
import { MONO } from "#/components/timeline/details/mono.ts";
import type { Call } from "@loft/client/timeline/callTexts";

/** Why a call failed, instead of what it would have shown. */
export const Problem = ({ content: { result } }: { readonly content: Call }) =>
  result?.isCleaned !== true && (
    <p data-find="" data-answer="" className={cn(MONO, "wrap-anywhere text-destructive")}>
      {result?.text}
    </p>
  );
