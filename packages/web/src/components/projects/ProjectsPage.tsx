import { calledServer } from "@loft/client/connection/serverTitles";
import { useListDoings } from "@loft/client/finding/listDoings";
import { useOlderCalled } from "@loft/client/finding/olderCalled";
import { useShownZone } from "@loft/client/finding/shownZone";
import { branchesWith, saidInBranch } from "@loft/client/projects/branchFacts";
import { projectsOnly } from "@loft/client/projects/listed";
import { everyBranch, fullName, treesOf } from "@loft/client/projects/threadList";
import type { Branch, Mark } from "@loft/client/projects/threadList";
import { isShownIn } from "@loft/client/projects/zoneOfPlace";
import { useProjects, useSubscriptions, useZones } from "@loft/client/queries/lists";
import { ProjectId } from "@loft/domain/Project";
import { byId, lineTo } from "@loft/domain/projectTree";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import type { Subscription } from "@loft/domain/Subscription";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import { chosenAs, facetOf, fits, groupsOf, stillThere, valueOf } from "@loft/plugin/client/facets";
import type { Facet } from "@loft/plugin/client/facets";
import { useView } from "@loft/plugin/client/view";
import { addedAt } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";
import { ListSearch } from "@loft/plugin/kit/ListSearch";
import { useChoosing } from "@loft/plugin/kit/choosing";
import { SelectionBar } from "@loft/plugin/kit/ListSelection";
import { Pages } from "@loft/plugin/web/Pages";
import { AppPage } from "@loft/ui/AppPage";
import { Button, buttonVariants } from "@loft/ui/button";
import { Choice } from "@loft/ui/Choice";
import { MenuButton } from "@loft/ui/ContextMenu";
import { Empty } from "@loft/ui/notes";
import { SettingsSection } from "@loft/ui/settingsLayout";
import { findingOf, useSearchedSection, writtenIn } from "@loft/ui/settingsSearch";
import { ShownThing } from "@loft/ui/ShownThing";
import { useNow } from "@loft/ui/useNow";
import { useSettledDown } from "@loft/ui/useSettledDown";
import * as SearchWords from "@loft/utils/SearchWords";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  AlarmClockIcon,
  CircleCheckIcon,
  EllipsisIcon,
  FolderInputIcon,
  FolderKanbanIcon,
  PlusIcon,
  RadioTowerIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { useMemo, useState } from "react";

import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { useAtList } from "#/components/projects/keepPlaces.ts";
import { PARTS } from "#/components/projects/parts.ts";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { useNewProject } from "#/components/projects/useNewProject.ts";
import { FoundRows, useProjectRows } from "#/components/projects/ProjectRows.tsx";
import { RecentlyDeleted } from "#/components/projects/RecentlyDeleted.tsx";
import { useSelectedProjects } from "#/components/projects/useSelectedProjects.ts";
import type { Page } from "#/components/settings/pages.ts";
import { SubscriptionList } from "#/components/subscriptions/SubscriptionList.tsx";
import { useOfWork } from "@loft/client/queries/together";
import { usePlugins } from "#/plugins/plugins.ts";

/** So many are among what a search of the settings has found. */
const MOST_FOUND = 8;

const ProjectStatus = Schema.Literals(["open", "settled", "attention", "working", "snoozed"]);
export type ProjectStatusFilter = typeof ProjectStatus.Type;

export interface ProjectsInitialFilter {
  readonly status?: ProjectStatusFilter | undefined;
  readonly parent?: ProjectId | undefined;
  readonly zone?: ZoneId | undefined;
}

const isProjectStatus = Schema.is(ProjectStatus);

const ProjectFilter = Schema.Struct({
  words: Schema.String,
  chosen: Schema.Array(Schema.String),
});
const ALL_PROJECTS: typeof ProjectFilter.Type = { words: "", chosen: [] };

const ATTENTION_MARKS: ReadonlySet<Mark> = new Set(["needsYou", "failed", "failedRunning", "hasFailed", "asks"]);
const WORKING_MARKS: ReadonlySet<Mark> = new Set(["running", "failedRunning", "awaits"]);

function useProjectList() {
  const now = useNow();
  const shownZone = useShownZone();
  const { open, done, allTrees } = useOfWork((known) => {
    const inSight =
      shownZone === undefined
        ? known.projects
        : known.projects.filter(({ zoneId }) => isShownIn(shownZone, onlyIn(zoneId)));
    const trees = treesOf({ ...known, projects: inSight }, now);
    return {
      open: projectsOnly(trees.open),
      done: projectsOnly(trees.done),
      allTrees: everyBranch([...trees.open, ...trees.done]),
    };
  });

  return { now, shownZone, open, done, all: everyBranch([...open, ...done]), allTrees };
}

function Projects({ after, initial }: { readonly after?: React.ReactNode; readonly initial?: ProjectsInitialFilter }) {
  const list = useProjectList();
  const { inside } = useSearchedSection({ id: null, title: "Projects" });
  if (inside === undefined) {
    return <ProjectList list={list} after={after} initial={initial} />;
  }

  const { now, all } = list;
  const { found: byItself = [], shown: others = [] } = Object.groupBy(all, (branch) =>
    findingOf(inside, writtenIn({ title: branch.project.name, says: saidInBranch(branch) })),
  );
  const listed = [...byItself, ...others];
  const more = listed.length - MOST_FOUND;

  return (
    <SettingsSection id={null} title="Projects">
      <FoundRows branches={listed.slice(0, MOST_FOUND)} now={now} />
      {more > 0 && (
        <div data-found={Math.max(0, byItself.length - MOST_FOUND)} className="p-1.5 text-center">
          <Link
            to="/projects"
            search={{ settings: undefined }}
            className={buttonVariants({ size: "xs", variant: "ghost-muted" })}
          >
            {more} more on their page
          </Link>
        </div>
      )}
    </SettingsSection>
  );
}

/** All projects as a compact filterable list with tree hierarchy, bulk actions, and folded settled projects. */
function ProjectList({
  list,
  after,
  initial,
}: {
  readonly list: ReturnType<typeof useProjectList>;
  readonly after?: React.ReactNode;
  readonly initial?: ProjectsInitialFilter | undefined;
}) {
  const { now, shownZone, open, done, all, allTrees } = list;
  const navigate = useNavigate();
  const ask = useAsk();
  const newProject = useNewProject();
  const { settle } = useListDoings();
  const [filter, setFilter] = useView("projects/filter", ProjectFilter, ALL_PROJECTS);
  const zones = useZones();
  const allProjects = useProjects();
  const known = byId(allProjects);

  const status = initial?.status;
  const parent = initial?.parent;
  const initialZone = initial?.zone;
  const urlChosen = useMemo(
    () => [
      ...(status === undefined ? [] : [chosenAs("status", status)]),
      ...(parent === undefined ? [] : [chosenAs("parent", parent)]),
      ...(initialZone === undefined ? [] : [chosenAs("zone", initialZone)]),
    ],
    [status, parent, initialZone],
  );
  const hasUrlFilter = urlChosen.length > 0;
  const urlKey = urlChosen.join("\0");
  const [urlWords, setUrlWords] = useState({ key: urlKey, words: "" });

  const activeWords = hasUrlFilter ? (urlWords.key === urlKey ? urlWords.words : "") : filter.words;
  const activeChosen = hasUrlFilter ? urlChosen : filter.chosen;
  const words = SearchWords.of(activeWords);
  // Old threads that are called so are in the list from then on, and their projects are found by them.
  const { isAsked } = useOlderCalled(activeWords, useSettledDown(activeWords), now);

  const hasParentChosen = activeChosen.some((one) => facetOf(one) === "parent");
  const hasSettledChosen = activeChosen.includes(chosenAs("status", "settled"));
  const pool = hasSettledChosen || hasParentChosen ? allTrees : all;

  const facets: ReadonlyArray<Facet<Branch>> = [
    {
      id: "status",
      name: "Status",
      of: (branch) => [
        branch.isSettled ? { id: "settled", name: "Settled" } : { id: "open", name: "Open" },
        ...(branch.mark !== undefined && ATTENTION_MARKS.has(branch.mark)
          ? [{ id: "attention", name: "Needs attention" }]
          : []),
        ...(branch.mark !== undefined && WORKING_MARKS.has(branch.mark) ? [{ id: "working", name: "Working" }] : []),
        ...(branch.project.snoozedUntil !== null && branch.project.snoozedUntil > now
          ? [{ id: "snoozed", name: "Snoozed" }]
          : []),
      ],
    },
    ...(hasParentChosen
      ? [
          {
            id: "parent",
            name: "Inside",
            of: ({ project }) => lineTo(known, project.parentId).map(({ id, name }) => ({ id, name })),
            called: (id: string) => known.get(ProjectId.make(id))?.name,
          } satisfies Facet<Branch>,
        ]
      : []),
    ...(zones.length > 1 && shownZone === undefined
      ? [
          {
            id: "zone",
            name: "Zone",
            of: ({ project }) => zones.filter(({ id }) => id === project.zoneId).map(({ id, name }) => ({ id, name })),
            called: (id: string) => zones.find((zone) => zone.id === id)?.name,
          } satisfies Facet<Branch>,
        ]
      : []),
  ];

  const chosen = stillThere(facets, activeChosen).filter((value) => facets.some(({ id }) => id === facetOf(value)));
  const isNarrowed = words.length > 0 || chosen.length > 0;
  const matched = isNarrowed ? branchesWith(pool, words).filter((branch) => fits(facets, branch, chosen)) : undefined;
  const found =
    matched !== undefined && hasSettledChosen
      ? matched.toSorted((one, other) => other.updatedAt - one.updatedAt)
      : matched;
  const groups = groupsOf(facets, pool, chosen);
  const filterKey = `${activeWords}\0${chosen.join("\0")}`;
  const { visibleBranches, several, rows } = useProjectRows(now, open, done, found, filterKey);
  const choosing = useChoosing(several, (raw) => ProjectId.make(raw));

  const onChoose = (next: ReadonlyArray<string>) => {
    setFilter({ words: activeWords, chosen: next });
    if (!hasUrlFilter) {
      return;
    }
    const nextStatus = next.filter((one) => facetOf(one) === "status").map(valueOf);
    const nextParent = next.filter((one) => facetOf(one) === "parent").map(valueOf);
    const nextZone = next.filter((one) => facetOf(one) === "zone").map(valueOf);
    const onlyUrlFacets =
      next.length > 0 &&
      nextStatus.length <= 1 &&
      nextParent.length <= 1 &&
      nextZone.length <= 1 &&
      next.every((one) => {
        const facet = facetOf(one);
        return facet === "status" || facet === "parent" || facet === "zone";
      });
    const statusValue = nextStatus[0];
    const nextSearch = onlyUrlFacets
      ? {
          ...(statusValue !== undefined && isProjectStatus(statusValue) ? { status: statusValue } : {}),
          ...(nextParent[0] === undefined ? {} : { parent: ProjectId.make(nextParent[0]) }),
          ...(nextZone[0] === undefined ? {} : { zone: ZoneId.make(nextZone[0]) }),
        }
      : {};
    const nextUrlKey = [
      ...(nextSearch.status === undefined ? [] : [chosenAs("status", nextSearch.status)]),
      ...(nextSearch.parent === undefined ? [] : [chosenAs("parent", nextSearch.parent)]),
      ...(nextSearch.zone === undefined ? [] : [chosenAs("zone", nextSearch.zone)]),
    ].join("\0");
    setUrlWords({ key: nextUrlKey, words: activeWords });
    void navigate({
      to: "/projects",
      search: nextSearch,
      replace: true,
    });
  };

  const add = (
    <Button size="xs" variant="outline" onClick={() => newProject()}>
      <PlusIcon />
      New project
    </Button>
  );

  const chosenBranches = visibleBranches.filter(({ project }) => several.ids.has(project.id));
  // Outermost selected branches: actions on a parent already cover its nested subprojects.
  const outermost = chosenBranches.filter(
    ({ project }) => !lineTo(known, project.parentId).some((ancestor) => several.ids.has(ancestor.id)),
  );
  const selected = useSelectedProjects(outermost, settle, several.none);

  if (all.length === 0 && !isNarrowed) {
    return (
      <>
        <section aria-label="Projects" className="grid justify-items-center">
          <Empty>No projects yet.</Empty>
          {add}
        </section>
        {after}
      </>
    );
  }

  const openOutermost = outermost.filter(({ isSettled }) => !isSettled);
  const toReopen = chosenBranches.filter(({ isSettled }) => isSettled);

  const reopen = () => selected.settle(toReopen, false);
  const canSettle = openOutermost.length > 0;

  return (
    <section aria-label="Projects" className="flex flex-1 flex-col">
      <div {...choosing} className="text-sm">
        <ListSearch
          what="projects"
          words={activeWords}
          onWords={(next) => {
            if (hasUrlFilter) {
              setUrlWords({ key: urlKey, words: next });
            } else {
              setFilter({ words: next, chosen });
            }
          }}
          groups={groups}
          chosen={chosen}
          onChoose={onChoose}
          end={<div className="ms-auto flex items-center gap-2 sm:h-7.5">{add}</div>}
        />
        {found?.length === 0 && !isAsked ? (
          <p className="px-2 py-2 text-muted-foreground max-md:text-base">No results</p>
        ) : (
          rows
        )}
      </div>
      {after !== undefined && <div className="pt-4">{after}</div>}
      <SelectionBar
        label="Actions for selected projects"
        chosenCount={chosenBranches.length}
        totalCount={visibleBranches.length}
        onAll={several.all}
        onNone={several.none}
      >
        {(canSettle || toReopen.length > 0) && (
          <Button size="sm" variant="outline" onClick={canSettle ? () => selected.settle(openOutermost, true) : reopen}>
            {canSettle ? <CircleCheckIcon /> : <RotateCcwIcon />}
            {canSettle ? "Settle" : "Reopen"}
          </Button>
        )}
        <Button size="sm" variant="destructive-outline" aria-label="Delete selected projects" onClick={selected.remove}>
          <Trash2Icon />
          Delete…
        </Button>
        <MenuButton
          side="top"
          entries={[
            canSettle && toReopen.length > 0 && { label: "Reopen", icon: RotateCcwIcon, onSelect: reopen },
            { label: "Move…", icon: FolderInputIcon, onSelect: selected.move },
            {
              label: "Snooze…",
              icon: AlarmClockIcon,
              onSelect: () => {
                ask({
                  kind: "snooze",
                  projects: chosenBranches.map(({ project }) => project),
                  onSnoozed: several.none,
                });
              },
            },
          ]}
          render={<Button size="icon-sm" variant="ghost-muted" aria-label="More for selected projects" />}
        >
          <EllipsisIcon />
        </MenuButton>
      </SelectionBar>
    </section>
  );
}

interface EventsProps {
  readonly part: SettingsPart;
  readonly subscriptions: ReadonlyArray<Subscription>;
}

/** What threads wait for, then what ended lately. */
export function Events({ part, subscriptions }: EventsProps) {
  const isOver = Object.groupBy(subscriptions, ({ state }) => (state._tag === "Ended" ? "over" : "open"));
  return (
    <SettingsSection {...part}>
      <SubscriptionList
        named
        subscriptions={[...(isOver.open ?? []), ...(isOver.over ?? [])]}
        empty="No threads are waiting for events."
      />
    </SettingsSection>
  );
}

/** What has agents work when nobody asks them, and below it the events that threads wait for. */
const ByItself = () => (
  <>
    {addedAt(usePlugins().contributed, Pages, "projects").map(({ plugin, key, thing }) => (
      <PluginBoundary key={key} plugin={plugin}>
        <thing.body />
      </PluginBoundary>
    ))}
    <AllEvents />
  </>
);

const AllEvents = () => <Events part={PARTS.events} subscriptions={useSubscriptions()} />;

/** What a link to the page says is to be seen of it. */
type ProjectsView = "automations" | undefined;
const viewsWith = (contributed: ReadonlyArray<Contributed>) =>
  [
    { id: "projects", name: "Projects" },
    { id: "automations", name: byItselfPage(contributed).title },
  ] as const;

interface ProjectsPageProps extends ProjectsInitialFilter {
  readonly view: ProjectsView;
  /** The key of what somebody came to see. */
  readonly row: string | undefined;
}

export function ProjectsPage({ view, row, status, parent, zone }: ProjectsPageProps) {
  const navigate = useNavigate();
  const shown = useMemo(() => ({ id: row, visit: 0 }), [row]);
  const initial = useMemo(() => ({ status, parent, zone }), [status, parent, zone]);
  const atList = useAtList();
  return (
    <AppPage
      name={view ?? ["projects", status, parent, zone].join(" ")}
      title={
        <Choice
          label="What is shown"
          size="sm"
          options={viewsWith(usePlugins().contributed)}
          value={view ?? "projects"}
          onChange={(next) => {
            void navigate({ to: "/projects", search: next === "automations" ? { view: next } : {}, replace: true });
          }}
        />
      }
    >
      <ShownThing value={shown}>
        {view === "automations" ? (
          <ByItself />
        ) : (
          <div className="contents" {...atList}>
            <Projects after={<RecentlyDeleted />} initial={initial} />
          </div>
        )}
      </ShownThing>
    </AppPage>
  );
}

// The search of the settings and the list of commands lead to these too, though they are pages of the app.

export const projectsPage: OwnPage = {
  name: "projects",
  title: "Projects",
  icon: FolderKanbanIcon,
  words: "instructions repository work",
  Things: thingsOf(useProjects, (projects) => {
    const known = byId(projects);
    return projects.map(({ id, name, parentId }) => ({
      key: id,
      title: name,
      ...(parentId === null ? {} : { detail: fullName(known, parentId) }),
    }));
  }),
  body: Projects,
};

const eventsPage: OwnPage = {
  name: "automations",
  title: PARTS.events.title,
  icon: RadioTowerIcon,
  parts: Object.values(PARTS),
  Things: thingsOf(useSubscriptions, (subscriptions) =>
    subscriptions.map(({ id, server, event, note }) => ({
      key: id,
      title: `${calledServer(server)}/${event}`,
      words: `${server} ${note}`,
    })),
  ),
  body: AllEvents,
};

/** The other view of the page. It is called as what a plugin has there, and as the events where none has anything. */
export const byItselfPage = (contributed: ReadonlyArray<Contributed>): Page => {
  const ofPlugins = addedAt(contributed, Pages, "projects").map(({ plugin, thing }) => ({
    name: eventsPage.name,
    plugin,
    page: thing,
  }));
  const { title, icon } = ofPlugins[0]?.page ?? eventsPage;
  return { name: eventsPage.name, title, icon, parts: [...ofPlugins, { name: eventsPage.name, page: eventsPage }] };
};
