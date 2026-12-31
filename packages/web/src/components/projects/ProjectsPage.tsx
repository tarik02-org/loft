import { useProjects, useSubscriptions } from "@loft/client/queries/lists";
import { useOfWork } from "@loft/client/queries/together";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import type { Subscription } from "@loft/domain/Subscription";
import { byId } from "@loft/domain/projectTree";
import { onlyIn } from "@loft/domain/Zones";
import { useView } from "@loft/plugin/client/view";
import { Pages } from "@loft/plugin/web/Pages";
import { Choice } from "@loft/ui/Choice";
import { Fold } from "@loft/ui/Fold";
import { ShownThing } from "@loft/ui/ShownThing";
import { Button, buttonVariants } from "@loft/ui/button";
import { Empty } from "@loft/ui/notes";
import { ListFilter, SettingsSection } from "@loft/ui/settingsLayout";
import { findingOf, useSearchedSection, writtenIn } from "@loft/ui/settingsSearch";
import { useNow } from "@loft/ui/useNow";
import { useSettledDown } from "@loft/ui/useSettledDown";
import { useOlderCalled } from "@loft/client/finding/olderCalled";
import * as SearchWords from "@loft/utils/SearchWords";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { FolderKanbanIcon, PlusIcon, RadioTowerIcon } from "lucide-react";
import { useContext, useMemo } from "react";

import { AppPage } from "@loft/ui/AppPage";
import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { branchesWith, saidInBranch } from "@loft/client/projects/branchFacts";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { DoneButton, ProjectTree } from "#/components/projects/ProjectTree.tsx";
import { PARTS } from "#/components/projects/parts.ts";
import { RecentlyDeleted } from "#/components/projects/RecentlyDeleted.tsx";
import type { Page } from "#/components/settings/pages.ts";
import { SubscriptionList } from "#/components/subscriptions/SubscriptionList.tsx";
import { addedAt } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";
import { projectsOnly } from "@loft/client/projects/listed";
import { everyBranch, fullName, treesOf } from "@loft/client/projects/threadList";
import { isShownIn } from "@loft/client/projects/zoneOfPlace";
import { useAtList } from "#/components/projects/keepPlaces.ts";
import { useShownZone } from "@loft/client/finding/shownZone";
import { calledServer } from "@loft/client/connection/serverTitles";

/** So many are among what a search of the settings has found. */
const MOST_FOUND = 8;

/** All projects as they are within each other, those that are done folded at the end. */
function Projects() {
  const now = useNow();
  const ask = useAsk();
  const shown = useContext(ShownThing);
  const [query, setQuery] = useView("words", Schema.String, "");
  const [showsSettled, setShowsSettled] = useView("settled", Schema.Boolean, false);
  const zone = useShownZone();
  const { open, done } = useOfWork((known) => {
    const inSight = known.projects.filter(({ zoneId }) => isShownIn(zone, onlyIn(zoneId)));
    const trees = treesOf({ ...known, projects: inSight }, now);
    return { open: projectsOnly(trees.open), done: projectsOnly(trees.done) };
  });
  const words = SearchWords.of(query);
  // Old threads that are called so are in the list from then on, and their projects are found by them.
  const { isAsked } = useOlderCalled(query, useSettledDown(query), now);
  const all = everyBranch([...open, ...done]);
  const found = branchesWith(all, words);
  const { inside } = useSearchedSection({ id: null, title: "Projects" });
  if (inside !== undefined) {
    const { found: byItself = [], shown: others = [] } = Object.groupBy(all, (branch) =>
      findingOf(inside, writtenIn({ title: branch.project.name, says: saidInBranch(branch) })),
    );
    const listed = [...byItself, ...others];
    const more = listed.length - MOST_FOUND;
    return (
      <SettingsSection id={null} title="Projects">
        <ProjectTree isFlat branches={listed.slice(0, MOST_FOUND)} now={now} />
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
  // Whoever came to see one sees it.
  const isWanted = everyBranch(done).some(({ project }) => project.id === shown.id);
  return (
    <SettingsSection
      id={null}
      title="Projects"
      filter={
        all.length > 0 && <ListFilter label="Search projects and their threads" value={query} onChange={setQuery} />
      }
      action={
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            ask({ kind: "new", parentId: null });
          }}
        >
          <PlusIcon />
          New project
        </Button>
      }
    >
      {all.length === 0 && <Empty>No projects yet.</Empty>}
      {words.length > 0 ? (
        found.length === 0 ? (
          !isAsked && all.length > 0 && <Empty>No results</Empty>
        ) : (
          <div>
            <ProjectTree isFlat branches={found} now={now} />
          </div>
        )
      ) : (
        <>
          {open.length > 0 && (
            <div>
              <ProjectTree branches={open} now={now} />
            </div>
          )}
          {done.length > 0 && (
            <div>
              <DoneButton
                open={showsSettled || isWanted}
                onToggle={() => {
                  setShowsSettled(!showsSettled);
                }}
              >
                {done.length} settled
              </DoneButton>
              <Fold open={showsSettled || isWanted} className="border-t border-border/50 max-md:border-0">
                <ProjectTree branches={done} now={now} />
              </Fold>
            </div>
          )}
        </>
      )}
    </SettingsSection>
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

interface ProjectsPageProps {
  readonly view: ProjectsView;
  /** The key of what somebody came to see. */
  readonly row: string | undefined;
}

export function ProjectsPage({ view, row }: ProjectsPageProps) {
  const navigate = useNavigate();
  const shown = useMemo(() => ({ id: row, visit: 0 }), [row]);
  const atList = useAtList();
  return (
    <AppPage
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
          <>
            <div className="contents" {...atList}>
              <Projects />
            </div>
            <RecentlyDeleted />
          </>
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
  formerly: { events: PARTS.events.id },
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
