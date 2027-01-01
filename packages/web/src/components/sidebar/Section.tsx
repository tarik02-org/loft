import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { isNews, standingOf } from "@loft/client/projects/threadList";
import { useOfWork } from "@loft/client/queries/together";
import { Button } from "@loft/ui/button";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { ArrowLeftIcon, SearchIcon } from "lucide-react";
import { createContext } from "react";
import type { Ref } from "react";

export const SectionSlot = createContext<HTMLDivElement | null>(null);

interface HeadProps {
  readonly ref?: Ref<HTMLButtonElement>;
  readonly onBack: () => void;
  readonly onSearch: () => void;
}

export function SectionHead({ ref, onBack, onSearch }: HeadProps) {
  const { labelOf } = useShortcuts();
  const activity = useOfWork(({ threads, requests, waits }) => {
    const { awaited, waiting } = standingOf(threads, requests, waits);
    if (waiting.length > 0) {
      return "asks";
    }
    return threads.some((thread) => isNews(awaited, thread)) ? "new" : undefined;
  });
  return (
    <div className="flex h-(--strip-height) shrink-0 items-center justify-between gap-1 ps-[calc(var(--title-bar-start,0px)+var(--corner-start)+--spacing(20))] pe-2">
      <Button
        ref={ref}
        size="sm"
        variant="ghost"
        className="relative"
        aria-label={
          activity === "asks"
            ? "Back to Loft. An agent needs you"
            : activity === "new"
              ? "Back to Loft. New activity"
              : "Back to Loft"
        }
        onClick={onBack}
      >
        <ArrowLeftIcon /> Loft
        {activity !== undefined && <ButtonDot tone={activity} />}
      </Button>
      <Button
        size="icon-sm"
        variant="ghost-muted"
        aria-label="Search Loft"
        title={withKeys("Search Loft", labelOf("search.open"))}
        onClick={onSearch}
      >
        <SearchIcon />
      </Button>
    </div>
  );
}
