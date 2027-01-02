import { useIsUnsure } from "@loft/client/connection/connection";
import type { Answerable, Next } from "@loft/client/finding/threadCard";
import { useAnswer } from "@loft/client/queries/requests";
import { useContinue, useStop } from "@loft/client/queries/threads";
import { usePluginActions } from "@loft/client/plugins/plugins";
import { detailOf } from "@loft/client/requests/approval";
import type { Answer, Request } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import { Button } from "@loft/ui/button";
import { cn } from "@loft/ui/utils";
import { Link } from "@tanstack/react-router";
import { CheckIcon, ChevronRightIcon, RotateCcwIcon, SquareIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { Said } from "#/components/cards/Said.tsx";

const Buttons = ({ children }: { readonly children: ReactNode }) => (
  <div className="mt-2.5 flex flex-wrap gap-1.5">{children}</div>
);

const Open = ({ threadId, onDone }: Pick<NextProps, "threadId" | "onDone">) => (
  <Button
    size="sm"
    variant="outline"
    render={<Link to="/threads/$threadId" params={{ threadId }} search={{}} onClick={onDone} />}
  >
    Open
  </Button>
);

interface NextProps {
  readonly next: Next;
  readonly threadId: ThreadId;
  /** Where the person sees all of what is asked. */
  readonly leadsTo: ThreadId;
  /** Whether all of it is known. Until then it has the room of the most that there may be. */
  readonly isKnown: boolean;
  /** Whether it only says something, where nothing in it can be pressed. */
  readonly isStill: boolean;
  readonly onDone: (() => void) | undefined;
}

/** What a person would do or want to know now: of each state something else. */
export function NextStep({ next, threadId, leadsTo, isKnown, isStill, onDone }: NextProps) {
  const room = !isKnown && "min-h-[4lh]";
  switch (next._tag) {
    case "Asked":
      return next.answerable === undefined ? (
        !isStill && (
          <Buttons>
            <Open threadId={leadsTo} onDone={onDone} />
          </Buttons>
        )
      ) : (
        <Answering key={next.request.id} request={next.request} answerable={next.answerable} isStill={isStill} />
      );
    case "Typing":
      return (
        !isStill && (
          <Buttons>
            <Open threadId={leadsTo} onDone={onDone} />
          </Buttons>
        )
      );
    case "Failed":
      return (
        <>
          {(next.why !== undefined || !isKnown) && (
            <p className={cn("mt-2 line-clamp-4 wrap-anywhere", room)}>{next.why}</p>
          )}
          {!isStill && <TryAgain threadId={threadId} />}
        </>
      );
    case "Works":
      return (
        <>
          <Steps key={next.steps === undefined ? "coming" : "known"} steps={next.steps} />
          {!isStill && <Stop threadId={threadId} />}
        </>
      );
    case "Said":
      return typeof next.text === "string" ? (
        <Said text={next.text} isSentOut={next.isSentOut} className="mt-2 line-clamp-4 first:mt-0" />
      ) : (
        !isKnown && <div className={cn("mt-2 first:mt-0", room)} />
      );
  }
}

const ROOMS = ["h-5.5", "h-11", "h-16.5"] as const;

/**
 * What an agent at work does. It has as many lines as there were steps when these were known first, and until then the room
 * of the most. The newest is always the last one: what comes by itself later is not to move the button below.
 */
function Steps({ steps }: Pick<Extract<Next, { readonly _tag: "Works" }>, "steps">) {
  const [lines] = useState(() => Math.min(Math.max(steps?.length ?? ROOMS.length, 1), ROOMS.length));
  return (
    <ol className={cn("mt-1.5 flex flex-col justify-end text-muted-foreground", ROOMS[lines - 1])}>
      {steps?.slice(-lines).map(({ id, label, isDone }) => (
        <li key={id} className={cn("flex h-5.5 items-center gap-1.5", !isDone && "text-popover-foreground")}>
          {isDone ? (
            <CheckIcon aria-label="Done" className="size-3 shrink-0 text-faint-foreground" />
          ) : (
            <ChevronRightIcon aria-hidden className="size-3 shrink-0 text-faint-foreground" />
          )}
          <span className="truncate">{label}</span>
        </li>
      ))}
    </ol>
  );
}

interface AnsweringProps {
  readonly request: Request;
  readonly answerable: Answerable;
  readonly isStill: boolean;
}

/** An answer for this once, by the same way as in the thread. */
function Answering({ request, answerable, isStill }: AnsweringProps) {
  const answer = useAnswer(request.id);
  const actions = usePluginActions();
  // It may be answered elsewhere since this device had it.
  const isUnsure = useIsUnsure();
  const isDisabled = isUnsure || answer.isPending || answer.data !== undefined;
  const send = (given: Answer) => {
    answer.mutate({ answer: given }, { failed: "Couldn't send the answer" });
  };
  if (answerable._tag === "Choice") {
    return (
      !isStill && (
        <Buttons>
          {answerable.choices.map(({ label, answer: given }) => (
            <Button
              key={label}
              size="sm"
              variant="outline"
              className="h-auto min-h-7 max-w-full py-1 text-start whitespace-normal wrap-anywhere"
              disabled={isDisabled}
              onClick={() => {
                send(given);
              }}
            >
              {label}
            </Button>
          ))}
        </Buttons>
      )
    );
  }
  const { about, detail } = answerable;
  return (
    <>
      {about !== undefined && <p className="mt-1.5 wrap-anywhere">{about}</p>}
      {detail !== undefined && (
        <blockquote
          className={cn(
            "mt-2 rounded-md bg-muted/60 px-2 py-1.5 wrap-anywhere whitespace-pre-wrap",
            request.ask._tag === "Approval" && detailOf(request.ask, actions).format !== "words" && "font-mono text-xs",
          )}
        >
          {detail}
        </blockquote>
      )}
      {!isStill && (
        <Buttons>
          <Button
            size="sm"
            disabled={isDisabled}
            onClick={() => {
              send({ _tag: "Approved" });
            }}
          >
            Allow
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isDisabled}
            onClick={() => {
              send({ _tag: "Declined" });
            }}
          >
            Decline
          </Button>
        </Buttons>
      )}
    </>
  );
}

function TryAgain({ threadId }: { readonly threadId: ThreadId }) {
  const goOn = useContinue(threadId);
  const isUnsure = useIsUnsure();
  return (
    <Buttons>
      <Button
        size="sm"
        variant="outline"
        disabled={isUnsure || goOn.isPending}
        onClick={() => {
          goOn.mutate(undefined, { failed: "Couldn't ask the agent to continue" });
        }}
      >
        <RotateCcwIcon />
        Try again
      </Button>
    </Buttons>
  );
}

function Stop({ threadId }: { readonly threadId: ThreadId }) {
  const stop = useStop(threadId);
  const isUnsure = useIsUnsure();
  return (
    <Buttons>
      <Button
        size="sm"
        variant="outline"
        disabled={isUnsure || stop.isPending}
        onClick={() => {
          stop.mutate(undefined, { failed: "Couldn't stop the agent" });
        }}
      >
        <SquareIcon />
        Stop
      </Button>
    </Buttons>
  );
}
