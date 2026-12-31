import { homesIn, SETTLED, SNOOZED } from "@loft/client/projects/homes";
import { pinnedAs, pinsOf } from "@loft/client/projects/pins";
import { useOfThreads, useProjects, useRequests } from "@loft/client/queries/lists";
import { useOfWork } from "@loft/client/queries/together";
import { isAwaited } from "@loft/domain/Request";
import { onlyIn } from "@loft/domain/Zones";
import { usePreference } from "@loft/plugin/client/view";
import { ContextMenu } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { Fold } from "@loft/ui/Fold";
import { Slides } from "@loft/ui/Slides";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { atStart } from "@loft/ui/titleBar";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import { Link, useParams } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CircleCheckIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { Ref } from "react";

import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { offerOf, useCommands } from "@loft/client/commands/offers";
import { ALL_SETTINGS, SettingsLink } from "#/components/frame/SettingsLink.tsx";
import { useSteps } from "#/components/frame/steps.ts";
import { ButtonDot } from "@loft/ui/ButtonDot";
import { DragArea, DropPlace, PinnedEntry, PinnedPlace, Section, usePins } from "#/components/sidebar/SidebarDrag.tsx";
import { DraftRows, useDraftHere } from "#/components/sidebar/DraftRows.tsx";
import { useThreadDraft, useThreadDrafts } from "@loft/client/drafts/useThreadDrafts";
import { AppRows } from "#/components/sidebar/AppRows.tsx";
import { LABEL, NAV_ROW, ROW } from "#/components/sidebar/rowLook.ts";
import { BranchRows, FoldButton } from "#/components/sidebar/rows.tsx";
import { namingNow, NOT_ASKED } from "@loft/client/finding/renaming";
import { useOutOfTheWay } from "@loft/client/finding/outOfTheWay";
import { useAtList } from "#/components/projects/keepPlaces.ts";
import { standAmong } from "@loft/client/projects/listed";
import { sectionsOf } from "@loft/client/projects/threadList";
import { useHasNewer, useIsDeveloperMode } from "@loft/client/queries/updates";
import { needsPerson } from "@loft/client/timeline/awaited";
import { isShownIn } from "@loft/client/projects/zoneOfPlace";
import { useShownZone } from "@loft/client/finding/shownZone";
import { ResumeTourChip } from "#/components/onboarding/ResumeTourChip.tsx";
import { ZoneSwitch } from "#/components/zones/ZoneSwitch.tsx";

/** The sidebar, the button that hides it and brings it back, and the arrows. */
export function Sidebar() {
  const [isHidden, setIsHidden] = usePreference("sidebar/is-hidden", Schema.Boolean, false);
  const { labelOf } = useShortcuts();
  /** Whether the thread that is written here has a row of its own by now. */
  const isBegun = useThreadDraft(useDraftHere()) !== undefined;
  const aside = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pages = useRef<HTMLDivElement>(null);
  const toggle = () => {
    setIsHidden(!isHidden);
  };
  useCommands({ "sidebar.toggle": toggle });
  useLayoutEffect(() => {
    // Whoever was in it is then at the button that brings it back.
    if (isHidden && aside.current?.contains(document.activeElement) === true) {
      button.current?.focus();
    }
  }, [isHidden]);
  const hasNewer = useHasNewer();
  const isDeveloperMode = useIsDeveloperMode();

  return (
    <>
      <Corner ref={button} isHidden={isHidden} onToggle={toggle} />
      <aside
        ref={aside}
        data-app-sidebar=""
        className={cn(
          "shrink-0 overflow-hidden border-sidebar-border bg-sidebar text-sidebar-foreground duration-(--fold-duration) ease-(--fold-ease) motion-reduce:transition-none",
          // It is there until it has gone, and out of reach from then on. As it comes, it is there at once.
          isHidden ? "invisible w-0 transition-[width,visibility]" : "w-(--sidebar-width) border-e transition-[width]",
        )}
      >
        {/* As wide as it is when open, so nothing in it moves with its border. */}
        <div className="flex h-full w-(--sidebar-width) flex-col">
          {/* Beside what lies over it in the first corner. */}
          <div className="flex h-(--strip-height) shrink-0 items-center ps-[calc(var(--title-bar-start,0px)+var(--corner-start)+--spacing(20))] pe-1.5">
            <div className="@container flex min-w-0 flex-1">
              <ZoneSwitch />
            </div>
          </div>
          <div ref={pages} className="max-h-3/5 shrink-0 space-y-0.5 overflow-y-auto px-2">
            <Tip says={withKeys("New", labelOf("thread.new"))} side="right">
              <Link to="/" activeOptions={{ exact: true, includeSearch: isBegun }} className={NAV_ROW}>
                <PlusIcon className="size-4.5 shrink-0" />
                <span className={LABEL}>New</span>
              </Link>
            </Tip>
            <Tip says={withKeys("Search", labelOf("search.open"))} side="right">
              <button
                type="button"
                className={NAV_ROW}
                onClick={() => {
                  offerOf("search.open", false)?.run();
                }}
              >
                <SearchIcon className="size-4.5 shrink-0" />
                <span className={LABEL}>Search</span>
              </button>
            </Tip>
            <AppRows within={pages} />
          </div>
          <Projects />
          <div className="space-y-1.5 p-2">
            <ResumeTourChip />
            <SettingsLink
              section={ALL_SETTINGS}
              title={withKeys("Settings", labelOf("settings.open"))}
              className={NAV_ROW}
            >
              <SettingsIcon className="size-4.5 shrink-0" />
              <span className={LABEL}>Settings</span>
              {(isDeveloperMode || hasNewer) && (
                <span className="ms-auto flex shrink-0 items-center gap-2">
                  {isDeveloperMode && (
                    <span className="bg-warning/15 px-1.5 text-2xs font-semibold text-warning-foreground">
                      Developer
                    </span>
                  )}
                  {hasNewer && (
                    <span
                      role="img"
                      aria-label="Updates are available"
                      className="size-2 shrink-0 rounded-full bg-primary"
                    />
                  )}
                </span>
              )}
            </SettingsLink>
          </div>
        </div>
      </aside>
    </>
  );
}

interface CornerProps {
  readonly ref: Ref<HTMLButtonElement>;
  readonly isHidden: boolean;
  readonly onToggle: () => void;
}

/**
 * What has one place on the screen, on every page and after the buttons of a window: over the head of the sidebar, which
 * comes and goes under it, and then before the first tab of whichever strip is there, or before the title. These keep
 * clear of it.
 */
function Corner({ ref, isHidden, onToggle }: CornerProps) {
  const requests = useRequests();
  const { threadId } = useParams({ strict: false });
  const { labelOf } = useShortcuts();
  // Whoever looks at the thread sees the question itself.
  const isTyped = useOfThreads((threads) => threads.some((thread) => thread.id !== threadId && needsPerson(thread)));
  const isAsked = isTyped || requests.some((request) => request.threadId !== threadId && isAwaited(request));
  const { back, forward } = useSteps();
  useCommands({ "page.back": back, "page.forward": forward });
  const label = isHidden ? "Show the sidebar" : "Hide the sidebar";
  return (
    <div
      ref={atStart}
      // What it does not cover is still of the strip.
      className="pointer-events-none fixed start-[calc(var(--title-bar-start,0px)+var(--corner-start))] top-(--safe-top) z-10 flex h-(--strip-height) items-center pe-1.5"
    >
      <Button
        ref={ref}
        size="icon-xs"
        variant="ghost-muted"
        aria-label={isHidden && isAsked ? `${label}. An agent needs you` : label}
        aria-expanded={!isHidden}
        title={withKeys(label, labelOf("sidebar.toggle"))}
        className="pointer-events-auto relative"
        onClick={onToggle}
      >
        <PanelLeftIcon />
        {isHidden && isAsked && <ButtonDot tone="asks" />}
      </Button>
      {(
        [
          { name: "Back", command: "page.back", go: back, Icon: ArrowLeftIcon },
          { name: "Forward", command: "page.forward", go: forward, Icon: ArrowRightIcon },
        ] as const
      ).map(({ name, command, go, Icon }) => (
        <Button
          key={name}
          size="icon-xs"
          variant="ghost-muted"
          aria-label={name}
          title={withKeys(name, labelOf(command))}
          disabled={go === undefined}
          className="pointer-events-auto"
          onClick={go}
        >
          <Icon />
        </Button>
      ))}
    </div>
  );
}

function Projects() {
  const now = useNow();
  const list = useRef<HTMLElement>(null);
  const atList = useAtList();
  const projects = useProjects();
  const pins = usePins(pinsOf(projects));
  const { shown } = pins;
  const draftHere = useDraftHere();
  const { threadId } = useParams({ strict: false });
  useEffect(() => {
    // Who goes elsewhere leaves the name as it is.
    namingNow.setState((asked) => (asked.at === threadId ? asked : NOT_ASKED));
  }, [threadId]);
  const drafts = useThreadDrafts(() => true, draftHere);
  const begun = new Set(drafts.map(({ at }) => at));
  const zone = useShownZone();
  const sections = useOfWork((lists) => {
    const inSight = lists.projects.filter(({ zoneId }) => isShownIn(zone, onlyIn(zoneId)));
    return sectionsOf({ ...lists, projects: pinnedAs(inSight, shown), begun }, now);
  });
  const { pinned, active, snoozed, settled } = sections;
  const { settledOpen, snoozedOpen, toggleSettled, toggleSnoozed, shownSettled, showMore } = useOutOfTheWay(settled);
  const atTheTop = drafts.filter(({ at }) => !projects.some(({ id }) => id === at));

  const view: ReadonlyArray<MenuEntry> = [
    {
      label: settledOpen ? "Hide settled" : "Show settled",
      icon: CircleCheckIcon,
      onSelect: toggleSettled,
    },
  ];
  return (
    <DragArea {...pins} list={list} inSight={pinned.map(({ project }) => project.id)}>
      <ContextMenu
        entries={() => view}
        render={
          <nav
            ref={list}
            aria-label="Projects"
            {...atList}
            className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-4 [overflow-anchor:none]"
          />
        }
      >
        <Slides list={list} homesOf={homesIn(sections)}>
          <PinnedPlace ids={pinned.map(({ project }) => project.id)}>
            {pinned.map((branch) => (
              <PinnedEntry key={branch.project.id} id={branch.project.id}>
                <BranchRows branch={branch} now={now} isApart />
              </PinnedEntry>
            ))}
          </PinnedPlace>
          <DropPlace id="threads">
            <Section title="Open">
              <DraftRows drafts={atTheTop} />
              {active.length + atTheTop.length === 0 && (
                <p className="px-2.5 py-1 text-xs text-sidebar-muted-foreground">Nothing open</p>
              )}
              {active.map((branch) => (
                <BranchRows key={branch.project.id} branch={branch} now={now} />
              ))}
            </Section>
          </DropPlace>
          {snoozed.length > 0 && (
            <section className="mt-3">
              <FoldButton name={SNOOZED} open={snoozedOpen} count={snoozed.length} onToggle={toggleSnoozed}>
                Snoozed
              </FoldButton>
              <Fold open={snoozedOpen}>
                {snoozed.map((branch) => (
                  <BranchRows key={branch.project.id} branch={branch} now={now} isApart isSnoozed />
                ))}
              </Fold>
            </section>
          )}
          {settled.length > 0 && (
            <section className="mt-3">
              <FoldButton
                name={SETTLED}
                open={settledOpen}
                holds={standAmong(settled, draftHere === undefined ? { threadId } : {}, now)}
                count={settled.length}
                onToggle={toggleSettled}
              >
                Settled
              </FoldButton>
              <Fold open={settledOpen}>
                <div className="[--sidebar-muted-foreground:var(--faint-foreground)]">
                  {shownSettled.map((branch) => (
                    <BranchRows key={branch.project.id} branch={branch} now={now} />
                  ))}
                </div>
                {showMore !== undefined && (
                  <button type="button" className={cn(ROW, "w-full cursor-pointer text-xs")} onClick={showMore}>
                    Show more
                  </button>
                )}
              </Fold>
            </section>
          )}
        </Slides>
      </ContextMenu>
    </DragArea>
  );
}
