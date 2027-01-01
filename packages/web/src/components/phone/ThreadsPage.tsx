import { ResumeTourChip } from "#/components/onboarding/ResumeTourChip.tsx";
import { offerOf } from "@loft/client/commands/offers";
import { useThreadDrafts } from "@loft/client/drafts/useThreadDrafts";
import { homesIn, SETTLED, SNOOZED } from "@loft/client/projects/homes";
import { narrowed } from "@loft/client/projects/narrowed";
import { sectionsOf } from "@loft/client/projects/threadList";
import type { Branch } from "@loft/client/projects/threadList";
import { waitingIn } from "@loft/client/projects/waiting";
import { useProjects } from "@loft/client/queries/lists";
import { useChoosing } from "@loft/client/finding/choosing";
import { useListDoings } from "@loft/client/finding/listDoings";
import { useOfWork } from "@loft/client/queries/together";
import type { Project } from "@loft/domain/Project";
import { Fold } from "@loft/ui/Fold";
import { Button } from "@loft/ui/button";
import { KEEPS_SCROLL } from "@loft/ui/pages";
import { slides, Slides } from "@loft/ui/Slides";
import { useNow } from "@loft/ui/useNow";
import { SearchIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Bar } from "#/components/phone/Bar.tsx";
import { Chips } from "#/components/phone/Chips.tsx";
import { Choosing } from "#/components/phone/Choosing.tsx";
import { ChosenBar } from "#/components/phone/ChosenBar.tsx";
import { ListContext } from "#/components/phone/listContext.ts";
import { useNarrowing } from "@loft/client/finding/narrowing";
import { BranchRows, FoldRow, PhoneDraftRow } from "#/components/phone/ProjectRows.tsx";
import { THREADS_PAGE } from "#/components/phone/wayBack.ts";
import { SnoozeSheet } from "#/components/phone/SnoozeSheet.tsx";
import { WaitingRow } from "#/components/phone/ThreadRow.tsx";
import { useIsList } from "#/components/projects/keepPlaces.ts";
import { useOutOfTheWay } from "@loft/client/finding/outOfTheWay";
import { ZoneTitle } from "#/components/zones/ZoneTitle.tsx";

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h2
        {...slides(`heading:${title}`)}
        id={id}
        className="px-2 pt-3.5 pb-1 text-sm font-medium text-faint-foreground"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Where the app begins on a phone: all threads, those first that wait for the person. */
export function ThreadsPage() {
  const now = useNow();
  useIsList();
  const list = useRef<HTMLDivElement>(null);
  const [snoozing, setSnoozing] = useState<ReadonlyArray<Project>>([]);
  const [isSnoozing, setIsSnoozing] = useState(false);
  const narrowing = useNarrowing();
  const { isMeant, isNarrowed } = narrowing;
  const doings = useListDoings();
  const projects = useProjects();
  const drafts = useThreadDrafts(() => true);
  const begun = new Set(drafts.map(({ at }) => at));
  const sections = useOfWork((lists) => sectionsOf({ ...lists, begun }, now));
  const pinned = narrowed(sections.pinned, isMeant);
  const active = narrowed(sections.active, isMeant);
  const waiting = useOfWork(waitingIn).filter(({ thread }) => {
    const project = projects.find(({ id }) => id === thread.projectId);
    return project !== undefined && isMeant(project);
  });
  const above = new Set<string>(waiting.map(({ thread }) => thread.id));
  // They are in no project yet, so in none that is chosen.
  const atTheTop = isNarrowed ? [] : drafts.filter(({ at }) => !projects.some(({ id }) => id === at));
  const shown = [...pinned, ...active];
  const { chosen, choose, selected, outermost, isAll, begin, leave, turnAll } = useChoosing(shown);
  return (
    <ListContext
      value={{
        ...doings,
        chosen,
        choose,
        snooze: (some) => {
          setSnoozing(some);
          setIsSnoozing(true);
        },
      }}
    >
      <div data-phone-screen="" className="relative flex min-w-0 flex-1 flex-col select-none">
        {/* All of the page moves, the title too. */}
        <div
          ref={list}
          {...{ [KEEPS_SCROLL]: "threads" }}
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-2 pb-[calc(var(--safe-bottom)+--spacing(28))]"
        >
          {chosen === undefined ? (
            <Slides list={list} homesOf={homesIn(sections)}>
              <header className="flex h-16 items-center ps-2 pe-1">
                <ZoneTitle />
                <Button
                  size="icon"
                  variant="ghost-muted"
                  className="size-11 rounded-full bg-secondary"
                  aria-label="Search"
                  onClick={() => {
                    offerOf("search.open", false)?.run();
                  }}
                >
                  <SearchIcon className="size-5" />
                </Button>
              </header>
              <ResumeTourChip className="mx-2 mb-2" />
              <Chips narrowing={narrowing} onSelect={begin} />
              {waiting.length > 0 && (
                <Section title="Needs you">
                  {waiting.map((one) => (
                    <WaitingRow key={one.thread.id} waiting={one} now={now} />
                  ))}
                </Section>
              )}
              {pinned.length > 0 && (
                <Section title="Pinned">
                  {pinned.map((branch) => (
                    <BranchRows key={branch.project.id} branch={branch} now={now} isApart above={above} />
                  ))}
                </Section>
              )}
              <Section title="Open">
                {atTheTop.map((draft) => (
                  <PhoneDraftRow key={draft.id} draft={draft} />
                ))}
                {active.length + atTheTop.length === 0 && (
                  <p className="px-2 py-2 text-base text-muted-foreground">Nothing open</p>
                )}
                {active.map((branch) => (
                  <BranchRows key={branch.project.id} branch={branch} now={now} above={above} />
                ))}
              </Section>
              <OutOfTheWay
                snoozed={narrowed(sections.snoozed, isMeant)}
                settled={narrowed(sections.settled, isMeant)}
                now={now}
                above={above}
              />
            </Slides>
          ) : (
            <>
              <header className="sticky top-0 z-10 -mx-2 grid h-16 grid-cols-[1fr_auto_1fr] items-center bg-background px-2">
                <Button variant="ghost" className="h-11 justify-self-start text-base" onClick={leave}>
                  Cancel
                </Button>
                <h1 className="text-base font-semibold tabular-nums">{selected.length} selected</h1>
                <Button variant="ghost" className="h-11 justify-self-end text-base" onClick={turnAll}>
                  {isAll ? "None" : "All"}
                </Button>
              </header>
              <ResumeTourChip className="mx-2 mb-2" />
              {pinned.length > 0 && (
                <Section title="Pinned">
                  <Choosing branches={pinned} now={now} />
                </Section>
              )}
              {active.length > 0 && (
                <Section title="Open">
                  <Choosing branches={active} now={now} />
                </Section>
              )}
            </>
          )}
        </div>
        {chosen === undefined ? (
          <Bar at={THREADS_PAGE} />
        ) : (
          <ChosenBar chosen={selected} outermost={outermost} onDone={leave} />
        )}
        <SnoozeSheet
          projects={snoozing}
          open={isSnoozing}
          onClose={() => {
            setIsSnoozing(false);
          }}
          onDone={leave}
        />
      </div>
    </ListContext>
  );
}

interface OutOfTheWayProps {
  readonly snoozed: ReadonlyArray<Branch>;
  readonly settled: ReadonlyArray<Branch>;
  readonly now: number;
  readonly above: ReadonlySet<string>;
}

/** What nobody has to look at now, each kind behind a row. */
function OutOfTheWay({ snoozed, settled, now, above }: OutOfTheWayProps) {
  const { settledOpen, snoozedOpen, toggleSettled, toggleSnoozed, shownSettled, showMore } = useOutOfTheWay(settled);
  return (
    <>
      {snoozed.length > 0 && (
        <div className="mt-3">
          <FoldRow
            name={SNOOZED}
            title="Snoozed"
            count={snoozed.length}
            isOpen={snoozedOpen}
            onToggle={toggleSnoozed}
          />
          <Fold open={snoozedOpen}>
            {snoozed.map((branch) => (
              <BranchRows key={branch.project.id} branch={branch} now={now} isApart isSnoozed above={above} />
            ))}
          </Fold>
        </div>
      )}
      {settled.length > 0 && (
        <div className="mt-3">
          <FoldRow
            name={SETTLED}
            title="Settled"
            count={settled.length}
            isOpen={settledOpen}
            onToggle={toggleSettled}
          />
          <Fold open={settledOpen}>
            {shownSettled.map((branch) => (
              <BranchRows key={branch.project.id} branch={branch} now={now} above={above} />
            ))}
            {showMore !== undefined && (
              <Button variant="ghost-muted" className="h-11 w-full" onClick={showMore}>
                Show more
              </Button>
            )}
          </Fold>
        </div>
      )}
    </>
  );
}
