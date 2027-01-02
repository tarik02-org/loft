import { textIn } from "@loft/plugin/client/Calls";
import { carrying } from "@loft/plugin/kit/carried";
import type { CallRowProps, CallViewProps } from "@loft/plugin/web/Looks";
import type { TabLabel } from "@loft/plugin/web/Tab";
import { useCarriedRow } from "@loft/ui/dragging";
import { MentionChip, OpenMentionContext } from "@loft/ui/MentionChip";
import { OPENS } from "@loft/ui/opens";
import { cn } from "@loft/ui/utils";
import * as Excerpt from "@loft/utils/Excerpt";
import { MessageSquareWarningIcon } from "lucide-react";
import { useContext } from "react";
import type { ReactNode } from "react";

import { reportIn } from "../Problem.ts";
import type { ProblemLine, Report } from "../Problem.ts";
import { useProblem, useProblems } from "../client/problems.ts";
import { HandingButtons, mentionOf } from "./handing.tsx";
import { Said } from "./Said.tsx";
import { StateMark } from "./StateMark.tsx";
import { STATES } from "./words.ts";

/** The problem that a call has reported, also one that the report came to later. Nothing once it is deleted. */
function useReported(answer: string) {
  const { data } = useProblems();
  const report = reportIn(answer);
  const isIt = (id: string) => report !== undefined && id.startsWith(report);
  return { problem: data?.find(({ reports }) => reports.some(isIt)), isIt };
}

/** In a thread, what an agent has reported there. */
export function ReportedRow({ call, answer, children }: CallRowProps) {
  const { problem } = useReported(answer);
  return children({
    icon: <MessageSquareWarningIcon aria-hidden className="size-4 text-icon-muted" />,
    title: "Reported problem",
    summary: problem?.title ?? Excerpt.line(textIn(call, "title") ?? ""),
    state: problem === undefined || problem.state === "open" ? undefined : STATES[problem.state],
    actions: problem && <HandingButtons problem={problem} isSmall />,
  });
}

const UNFOLDED = "ps-6 pe-2 pt-1 text-sm";

/** What the agent said of it, once that row is opened. */
export function ReportedView({ call, answer, isError, fallback }: CallViewProps) {
  const { problem, isIt } = useReported(answer);
  const happened = textIn(call, "happened");
  if (isError || happened === undefined || textIn(call, "report") !== undefined) {
    return fallback;
  }
  const said = { happened, instead: textIn(call, "instead") ?? null };
  return problem === undefined ? (
    <div className={UNFOLDED}>
      <Said parts={partsOf(said)} />
    </div>
  ) : (
    <OfProblem problem={problem} said={said} isIt={isIt} />
  );
}

type Told = Pick<Report, "happened" | "instead">;
const partsOf = ({ happened, instead }: Told) =>
  [
    ["Happened", happened],
    ["Instead", instead],
  ] as const;

interface OfProblemProps {
  readonly problem: ProblemLine;
  /** By the call itself. */
  readonly said: Told;
  readonly isIt: (report: string) => boolean;
}

function OfProblem({ problem, said, isIt }: OfProblemProps) {
  const { data } = useProblem(problem.id);
  // An agent may have found a way around after the call.
  const later = data?.reports.find(({ id }) => isIt(id));
  const mention = mentionOf(problem);
  const openMention = useContext(OpenMentionContext);
  const carried = useCarriedRow(carrying(mention));
  return (
    <div className={cn(UNFOLDED, "grid justify-items-start gap-2")}>
      <Said parts={partsOf({ ...said, instead: later?.instead ?? said.instead })} />
      <span {...carried}>
        <MentionChip
          {...OPENS}
          mention={mention}
          onClick={() => {
            openMention?.(mention);
          }}
        />
      </span>
    </div>
  );
}

interface LabelProps {
  readonly id: string;
  readonly written: string;
  readonly children: (label: TabLabel) => ReactNode;
}

/** How a message shows a problem that it speaks of. */
export function ProblemLabel({ id, written, children }: LabelProps) {
  const problem = useProblems().data?.find((one) => one.id === id);
  return children({
    title: problem?.title ?? written,
    icon: <StateMark state={problem?.state ?? "open"} className="size-3.5 shrink-0" />,
  });
}
