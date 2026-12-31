import { useAnswering } from "@loft/client/answering/useAnswering";
import type { Answering } from "@loft/client/answering/useAnswering";
import type { Request } from "@loft/domain/Request";
import { useIsLong } from "@loft/ui/useIsLong";
import type { RefObject } from "react";

export interface CardProps {
  readonly request: Request;
  /** The subagent that asks, if one does. */
  readonly by: string | undefined;
  /** Such as how high it may be: what it says scrolls then, and what it is answered with stays in sight. */
  readonly className?: string;
  /** What it is answered with, to tell whether that is in sight. */
  readonly actionsRef?: RefObject<HTMLDivElement | null>;
  /** Whether it is the one that a key answers. */
  readonly isAsked?: boolean;
}

/** What a person has done with a request, where nothing flickers that is unsure for a moment only. */
export function useRequest(request: Request): Answering {
  const answering = useAnswering(request);
  const isLongUnsure = useIsLong(answering.isUnsure);
  return { ...answering, isPending: answering.isPending || isLongUnsure };
}
