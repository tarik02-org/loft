import { showHidden } from "@loft/domain/hiddenText";
import { isLeave, RequestId } from "@loft/domain/Request";
import type { Ask, LeaveAsk, Request } from "@loft/domain/Request";
import { CheckIcon, Undo2Icon, XIcon } from "lucide-react";
import { useContext, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { SightContext } from "@loft/client/requests/inSight";
import { AnsweredQuestions } from "#/components/requests/AnsweredQuestions.tsx";
import { LeaveRow, leavesIn } from "#/components/requests/LeaveRow.tsx";
import { partsOfQuestion } from "#/components/requests/QuestionText.tsx";
import { RequestCard } from "#/components/requests/RequestCard.tsx";
import { LogRow } from "@loft/ui/LogRow";
import { describeAnswer } from "@loft/client/requests/requests";
import type { RowOf } from "@loft/client/timeline/row";
import { useUndo } from "@loft/client/queries/requests";
import { Button } from "@loft/ui/button";
import { Tip } from "@loft/ui/Tip";

/** How much of what it is answered with has to be seen. */
const IN_SIGHT = 0.9;
/** So long, in milliseconds, one that comes is on its way into sight. */
const COMES = 500;

interface RequestInTimelineProps {
  readonly request: Request;
  readonly by: string | undefined;
}

/** No higher than the room between what lies over both ends, so that who is at the end sees all it can be answered with. */
const ROOM = "max-h-[max(11rem,calc(100cqh-var(--over-top,0px)-var(--over-bottom,0px)-(--spacing(16))))]";

/** A request that waits, at the end of the conversation. */
export function RequestInTimeline({ request, by }: RequestInTimelineProps) {
  const { report, asked, under, isOpening } = useContext(SightContext);
  const actions = useRef<HTMLDivElement>(null);
  const { id } = request;
  const wasThere = useEffectEvent(isOpening);
  const [cameAt] = useState(() => performance.now());
  useLayoutEffect(() => {
    if (actions.current === null) {
      return undefined;
    }
    let coming: number | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        // On a page that is not shown it has no size, and that tells nothing.
        if (entry === undefined || entry.boundingClientRect.height === 0) {
          return;
        }
        window.clearTimeout(coming);
        // `isIntersecting` is also true of a part of it, in some browsers.
        const isSeen = entry.intersectionRatio >= IN_SIGHT;
        const left = cameAt + COMES - performance.now();
        const comes = !isSeen && left > 0 && !wasThere();
        report(id, isSeen ? "in" : comes ? "comes" : "out");
        if (comes) {
          coming = window.setTimeout(() => {
            report(id, "out");
          }, left);
        }
      },
      {
        root: actions.current.closest("[data-anchored-scroll]"),
        rootMargin: `0px 0px ${-under}px 0px`,
        threshold: IN_SIGHT,
      },
    );
    observer.observe(actions.current);
    return () => {
      window.clearTimeout(coming);
      observer.disconnect();
    };
  }, [id, report, under, cameAt]);
  return <RequestCard request={request} by={by} className={ROOM} actionsRef={actions} isAsked={asked === id} />;
}

/** Questions by what is asked, without what explains that. */
const inWords = (ask: Exclude<Ask, LeaveAsk>): Exclude<Ask, LeaveAsk> =>
  ask._tag === "Questions"
    ? { ...ask, questions: ask.questions.map((one) => ({ ...one, question: partsOfQuestion(one).label })) }
    : ask;

function UndoButton({ id }: { readonly id: string }) {
  const undo = useUndo();
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      isBusy={undo.isPending}
      onClick={() => {
        undo.mutate(RequestId.make(id), { failed: "Couldn't undo it" });
      }}
    >
      Undo
    </Button>
  );
}

/** What became of a request, in a line. What a person said to questions is there whole, and leave opens. */
export function Answered({ row }: { readonly row: RowOf<"answered"> }) {
  const [leave] = leavesIn([row]);
  if (leave !== undefined) {
    return <LeaveRow of={leave} />;
  }
  const { ask, answer, by } = row;
  if (isLeave(ask)) {
    return null;
  }
  if (ask._tag === "Questions" && answer._tag === "Said") {
    return <AnsweredQuestions id={row.id} by={by} ask={ask} answer={answer} />;
  }
  const Icon =
    answer._tag === "Declined" || answer._tag === "Outdated"
      ? XIcon
      : answer._tag === "Withdrawn" || (answer._tag === "Changed" && answer.isUndone)
        ? Undo2Icon
        : CheckIcon;
  const text = showHidden(`${describeAnswer(inWords(ask), answer)}${by === undefined ? "" : ` · ${by}`}`);
  // What a setting is by now stands at the end of it, and on a phone that would be cut.
  const isWhole = ask._tag === "Change";
  return (
    <LogRow
      icon={<Icon aria-hidden className="size-4 text-icon-muted" />}
      wrapLabel={isWhole}
      label={
        <Tip says={text} whenCut>
          <span className={isWhole ? "block" : "block truncate"}>{text}</span>
        </Tip>
      }
      trailing={ask._tag === "Change" && answer._tag === "Changed" && !answer.isUndone && <UndoButton id={row.id} />}
    />
  );
}
