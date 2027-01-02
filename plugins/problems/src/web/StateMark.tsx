import { CircleCheckIcon, CircleDotIcon, CircleSlashIcon } from "lucide-react";

import type { ProblemState } from "../Problem.ts";

const MARKS = { open: CircleDotIcon, done: CircleCheckIcon, declined: CircleSlashIcon } as const;

/** Whether a problem is open, as a sign. */
export function StateMark({ state, className }: { readonly state: ProblemState; readonly className: string }) {
  const Icon = MARKS[state];
  return <Icon aria-label={state === "open" ? "Open" : "Resolved"} className={className} />;
}
