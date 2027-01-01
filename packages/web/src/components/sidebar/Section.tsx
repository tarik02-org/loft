import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { useOfThreads, useRequests } from "@loft/client/queries/lists";
import { needsPerson } from "@loft/client/timeline/awaited";
import { isAwaited } from "@loft/domain/Request";
import { Button } from "@loft/ui/button";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { useParams } from "@tanstack/react-router";
import { ArrowLeftIcon, SearchIcon } from "lucide-react";
import { createContext } from "react";
import type { Ref } from "react";

export const SectionSlot = createContext<HTMLDivElement | null>(null);

export function useAskedAway() {
  const requests = useRequests();
  const { threadId } = useParams({ strict: false });
  const typed = useOfThreads((threads) => threads.some((thread) => thread.id !== threadId && needsPerson(thread)));
  return typed || requests.some((request) => request.threadId !== threadId && isAwaited(request));
}

interface HeadProps {
  readonly ref?: Ref<HTMLButtonElement>;
  readonly onBack: () => void;
  readonly onSearch: () => void;
}

export function SectionHead({ ref, onBack, onSearch }: HeadProps) {
  const { labelOf } = useShortcuts();
  const asked = useAskedAway();
  return (
    <div className="flex h-(--strip-height) shrink-0 items-center justify-between gap-1 ps-[calc(var(--title-bar-start,0px)+var(--corner-start)+--spacing(20))] pe-2">
      <Button
        ref={ref}
        size="sm"
        variant="ghost"
        className="relative"
        aria-label={asked ? "Back to Loft. An agent needs you" : "Back to Loft"}
        onClick={onBack}
      >
        <ArrowLeftIcon /> Loft
        {asked && <ButtonDot tone="asks" />}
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
