import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { XIcon } from "lucide-react";
import { useContext } from "react";
import { Resume } from "#/components/onboarding/state.ts";

export function ResumeTourChip({ className }: { readonly className?: string }) {
  const resume = useContext(Resume);
  if (resume === undefined) {
    return null;
  }
  return (
    <div
      data-onboarding-resume=""
      className={cn(
        "flex items-center rounded-(--control-radius) border border-primary/35 bg-chosen px-2.5 py-1.5",
        className,
      )}
    >
      <button
        type="button"
        className="min-w-0 flex-1 cursor-pointer text-start text-xs font-medium hover:underline"
        onClick={resume.start}
      >
        Resume setup tour<span className="block truncate font-normal text-muted-foreground">{resume.label}</span>
      </button>
      <Button size="icon-xs" variant="ghost-muted" aria-label="Dismiss setup tour" onClick={resume.dismiss}>
        <XIcon />
      </Button>
    </div>
  );
}
