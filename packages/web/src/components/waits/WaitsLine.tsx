import { showHidden } from "@loft/domain/hiddenText";
import type { CallId } from "@loft/domain/CallId";
import type { CallSilence, PutAwayBy, ThreadId, ThreadState } from "@loft/domain/Thread";
import { waitsWhile } from "@loft/domain/WaitsFor";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import { keyOfWait, kindInWords } from "@loft/client/timeline/awaited";
import { useWaitsOf } from "@loft/client/queries/lists";
import { useUpdateProjects } from "@loft/client/queries/projects";
import { useUpdateThread } from "@loft/client/queries/threads";
import { useOfWork } from "@loft/client/queries/together";
import { usePutAway } from "#/components/waits/usePutAway.ts";
import { ContextMenu, MenuButton } from "@loft/ui/ContextMenu";
import { SilentFor } from "@loft/ui/SilentFor";
import { Tip } from "@loft/ui/Tip";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as Plural from "@loft/utils/Plural";
import { wakeTime } from "@loft/utils/wallClock";
import { HourglassIcon, PauseIcon } from "lucide-react";
import { Fragment, useState } from "react";

import { ShownWait } from "#/components/waits/ShownWait.tsx";
import type { Ways } from "#/components/waits/ShownWait.tsx";
import { WaitRow } from "#/components/waits/WaitRow.tsx";

const PART =
  "cursor-pointer rounded-sm text-foreground/85 whitespace-nowrap pointer-coarse:-my-2 pointer-coarse:py-2 outline-none hover:text-foreground hover:underline focus-visible:inset-ring-2 focus-visible:inset-ring-ring";

interface PartProps {
  readonly threadId: ThreadId;
  readonly ways: Ways;
  /** Whether these do not come for now. */
  readonly isPaused?: boolean;
}

/** One that stands by itself, by its name. */
function One({
  threadId,
  wait,
  ways,
  silence,
  isPaused = false,
}: PartProps & { readonly wait: WaitsFor; readonly silence: CallSilence | undefined }) {
  const now = useNow();
  const name = showHidden(wait.name);
  return (
    <ShownWait threadId={threadId} wait={wait} ways={ways}>
      {({ open, entries, tip, problem }) => (
        <span className="flex min-w-0 items-center gap-1">
          {open === undefined ? (
            <MenuButton
              entries={entries}
              align="start"
              side="top"
              render={<button type="button" className={PART} aria-label={name} />}
            >
              {name}
            </MenuButton>
          ) : (
            <ContextMenu entries={() => entries} render={<span className="flex min-w-0" />}>
              <Tip says={problem ?? tip ?? name} whenCut={problem === undefined && tip === undefined}>
                <button type="button" className={PART} onClick={open}>
                  {name}
                </button>
              </Tip>
            </ContextMenu>
          )}
          {silence !== undefined && <SilentFor silence={silence} />}
          {problem !== undefined && !isPaused && <span className="shrink-0 text-error-foreground">can't receive</span>}
          {wait.at !== undefined && wait.at > now && !isPaused && (
            <span className="shrink-0">{wakeTime(wait.at, now)}</span>
          )}
        </span>
      )}
    </ShownWait>
  );
}

/** Several of a kind, which a press shows one by one. */
function Several({
  threadId,
  kind,
  waits,
  ways,
  isPaused = false,
}: PartProps & { readonly kind: string; readonly waits: ReadonlyArray<WaitsFor> }) {
  const [isOpen, setIsOpen] = useState(false);
  /** What is gone to is not to lie under this. */
  const leaving =
    <Of extends ReadonlyArray<unknown>>(go: (...of: Of) => void) =>
    (...of: Of) => {
      setIsOpen(false);
      go(...of);
    };
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger className={PART}>{Plural.count(waits.length, kind)}</PopoverTrigger>
      <PopoverPopup side="top" align="start" width="md" padding="none">
        <div className="max-h-80 overflow-y-auto p-1">
          {waits.map((wait) => (
            <WaitRow
              key={keyOfWait(wait)}
              threadId={threadId}
              wait={wait}
              isPaused={isPaused}
              ways={{ openThread: leaving(ways.openThread), openCommand: leaving(ways.openCommand) }}
            />
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** What goes on beside an agent that works. All else has nothing to do with what it does now. */
const isBeside = ({ _tag }: WaitsFor) => _tag === "Call" || _tag === "Subagent" || _tag === "Thread";

interface WaitsLineProps extends PartProps {
  readonly state: ThreadState;
  /** Whether what runs beside the agent is in sight elsewhere. */
  readonly isSeenBeside: boolean;
  /** Of calls that the agent went on without. */
  readonly silences: ReadonlyMap<CallId, CallSilence | undefined>;
}

/** Has it all go on again. Writing there does the same, and only reading does not. */
function Reopen({ threadId, putAway }: { readonly threadId: ThreadId; readonly putAway: PutAwayBy }) {
  const projectId = useOfWork(({ threads }) => threads.find(({ id }) => id === threadId)?.projectId);
  const thread = useUpdateThread(threadId);
  const projects = useUpdateProjects();
  return (
    <button
      type="button"
      className={cn(PART, "shrink-0 font-medium")}
      onClick={() => {
        if (putAway === "thread") {
          thread.mutate({ settled: false }, { failed: "Couldn't reopen the thread" });
        } else if (projectId !== undefined) {
          projects.mutate(
            { projectIds: [projectId], change: { settled: false } },
            { failed: "Couldn't reopen the project" },
          );
        }
      }}
    >
      Reopen
    </button>
  );
}

/**
 * That a thread goes on by itself, and after what, or that this is paused while the thread is put away. It lies over the
 * room that a conversation has at its end, so nothing moves as it comes and goes.
 */
export function WaitsLine({ threadId, state, isSeenBeside, silences, ways }: WaitsLineProps) {
  const all = useWaitsOf(threadId);
  const putAway = usePutAway(threadId);
  const isWorking = state === "running";
  // That one waits for its turn is said above the message field.
  const waits = isWorking ? (isSeenBeside ? [] : all.filter(isBeside)) : all.filter(({ _tag }) => _tag !== "Turn");
  if (waits.length === 0 && putAway === undefined) {
    return null;
  }
  const waking = waitsWhile(waits, { isPutAway: putAway !== undefined });
  const paused = waits.filter((one) => !waking.includes(one));
  const settled = putAway !== undefined && (
    <>
      <PauseIcon aria-hidden className="size-3 shrink-0 opacity-70" />
      <span className="shrink-0">{paused.length > 0 ? "Paused while settled:" : "Settled"}</span>
    </>
  );

  return (
    <div
      role="group"
      data-waits-line=""
      aria-label={isWorking ? "Running alongside the agent" : "What the thread is waiting for"}
      // A part of it would look out below the list of a sign.
      className="flex h-6 w-fit max-w-full min-w-0 items-center gap-1.5 rounded-md bg-background px-2 text-xs text-muted-foreground transition-opacity duration-150 group-has-data-suggestions/field:invisible starting:opacity-0 motion-reduce:transition-none"
    >
      {waking.length > 0 && (
        <>
          <HourglassIcon aria-hidden className="size-3 shrink-0 opacity-70" />
          <span className="shrink-0">{isWorking ? "Meanwhile:" : "Continues after:"}</span>
        </>
      )}
      {waking.length === 0 && settled}
      {waits.length > 0 && (
        <div className="flex min-w-0 items-center gap-1.5 scroll-px-[50%] overflow-x-auto overflow-y-hidden overscroll-x-contain whitespace-nowrap bars-none *:shrink-0 pointer-coarse:h-8">
          <Parts threadId={threadId} waits={waking} silences={silences} ways={ways} />
          {waking.length > 0 && settled}
          <Parts threadId={threadId} waits={paused} silences={silences} ways={ways} isPaused />
        </div>
      )}
      {putAway !== undefined && <Reopen threadId={threadId} putAway={putAway} />}
    </div>
  );
}

interface PartsProps extends Pick<WaitsLineProps, "threadId" | "silences" | "ways"> {
  readonly waits: ReadonlyArray<WaitsFor>;
  readonly isPaused?: boolean;
}

/** These one after the other, several of a kind in one. */
function Parts({ threadId, waits, silences, ways, isPaused = false }: PartsProps) {
  return [...Map.groupBy(waits, (one) => kindInWords(one) ?? keyOfWait(one))].map(([kind, [one, ...others]], index) => (
    <Fragment key={kind}>
      {index > 0 && <span aria-hidden>·</span>}
      {one !== undefined &&
        (others.length === 0 ? (
          <One
            threadId={threadId}
            wait={one}
            ways={ways}
            silence={one._tag === "Call" ? silences.get(one.callId) : undefined}
            isPaused={isPaused}
          />
        ) : (
          <Several threadId={threadId} kind={kind} waits={[one, ...others]} ways={ways} isPaused={isPaused} />
        ))}
    </Fragment>
  ));
}
