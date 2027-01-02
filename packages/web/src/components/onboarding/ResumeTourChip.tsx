import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { XIcon } from "lucide-react";

import { begin, useBegun, useProgress } from "#/components/onboarding/progress.ts";
import type { Progress } from "#/components/onboarding/progress.ts";

const LABELS: Readonly<Record<Exclude<Progress, "new" | "done">, string>> = {
  plugins: "Plugins",
  models: "Models",
  environments: "Environments",
  coding: "Coding",
  chats: "Chats",
  security: "Passkey",
  composer: "First thread",
};

/** The way back to a tour that somebody has left. */
export function ResumeTourChip({ className }: { readonly className?: string }) {
  const [progress, keep] = useProgress();
  const isGoing = useBegun() !== undefined;
  if (isGoing || progress === "new" || progress === "done") {
    return null;
  }

  return (
    <div
      className={cn(
        "flex items-center rounded-(--control-radius) border border-primary/35 bg-chosen px-2.5 py-1.5",
        className,
      )}
    >
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer text-start text-xs font-medium hover:underline"
        onClick={() => {
          begin(progress);
        }}
      >
        Resume setup tour
        <span className="block truncate font-normal text-muted-foreground">{LABELS[progress]}</span>
      </button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label="Dismiss setup tour"
        onClick={() => {
          keep("done");
        }}
      >
        <XIcon />
      </Button>
    </div>
  );
}
