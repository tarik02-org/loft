import { useProjects, useSubscriptions, useThreads } from "@loft/client/queries/lists";
import { useOfWork } from "@loft/client/queries/together";
import { useBringOfProject } from "@loft/client/queries/broughtThreads";
import type * as Project from "@loft/domain/Project";
import { settingsParts } from "@loft/domain/SettingsPart";
import type * as Thread from "@loft/domain/Thread";
import { byId, insideOf, lineTo } from "@loft/domain/projectTree";
import { useView } from "@loft/plugin/client/view";
import { Blocks } from "@loft/plugin/web/Blocks";
import { Choice } from "@loft/ui/Choice";
import { ContextMenu, MenuButton } from "@loft/ui/ContextMenu";
import { Waiting } from "@loft/ui/Waiting";
import { Fold } from "@loft/ui/Fold";
import { ShownThing } from "@loft/ui/ShownThing";
import { Button } from "@loft/ui/button";
import { Empty } from "@loft/ui/notes";
import { OpenSource, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Plural from "@loft/utils/Plural";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { EllipsisIcon, FolderPlusIcon, MessageSquareIcon, SquarePenIcon } from "lucide-react";
import { Fragment, useMemo } from "react";

import { AppPage } from "@loft/ui/AppPage";
import { Holding } from "#/components/phone/Holding.tsx";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { ProjectSettings } from "#/components/projects/ProjectSettings.tsx";
import { DoneButton, MarkState, ProjectTree } from "#/components/projects/ProjectTree.tsx";
import { EndingWords } from "#/components/sidebar/EndingWords.tsx";
import { Events } from "#/components/projects/ProjectsPage.tsx";
import { useProjectMenu, useThreadMenu } from "#/components/projects/menus.ts";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { addedAt } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";
import { everyBranch, isEmpty, markOfThread, treesOf } from "@loft/client/projects/threadList";
import type { Branch } from "@loft/client/projects/threadList";

const PARTS = settingsParts({
  inside: { title: "Inside" },
  threads: { title: "Threads" },
  events: { title: "Events" },
});

/** What a link to the page says is to be seen of it. */
type AboutView = "settings" | undefined;
const VIEWS = [
  { id: "work", name: "Work" },
  { id: "settings", name: "Settings" },
] as const;

interface AboutPageProps {
  readonly project: Project.Project;
  readonly view: AboutView;
  /** The key of what somebody came to see. */
  readonly row: string | undefined;
}

/** All about one project, beside its conversations. */
export function AboutPage({ project, view, row }: AboutPageProps) {
  const projects = useProjects();
  const now = useNow();
  const navigate = useNavigate();
  const shown = useMemo(() => ({ id: row, visit: 0 }), [row]);
  const { open, done } = useOfWork((known) => treesOf(known, now));
  const branch = everyBranch([...open, ...done]).find((one) => one.project.id === project.id);
  const line = lineTo(byId(projects), project.parentId);
  const openSource = useOpenSource();
  const isPhone = useIsPhone();
  const choice = (
    <Choice
      label="What is shown"
      size="sm"
      className="max-md:mx-3 max-md:w-auto max-md:*:h-9 max-md:*:flex-1"
      options={VIEWS}
      value={view ?? "work"}
      onChange={(next) => {
        void navigate({
          to: "/projects/$projectId/about",
          params: { projectId: project.id },
          search: next === "settings" ? { view: next } : {},
          replace: true,
        });
      }}
    />
  );
  const above = line.map(({ id, name }) => (
    <Link
      key={id}
      to="/projects/$projectId/about"
      params={{ projectId: id }}
      search={view === undefined ? {} : { view }}
      className="max-w-48 truncate text-muted-foreground hover:text-foreground"
    >
      {name}
    </Link>
  ));
  const slash = (
    <span aria-hidden className="text-icon-muted">
      /
    </span>
  );
  return (
    <AppPage
      title={
        isPhone ? (
          <div className="min-w-0 leading-5">
            <h1 className="truncate">{project.name}</h1>
            {/* The way back leads to all of them. */}
            {above.length > 0 && (
              <nav aria-label="Where it is" className="flex min-w-0 gap-1.5 text-xs font-normal">
                {above.map((link, index) => (
                  <Fragment key={link.key}>
                    {index > 0 && slash}
                    {link}
                  </Fragment>
                ))}
              </nav>
            )}
          </div>
        ) : (
          <nav aria-label="Where it is" className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <Link to="/projects" search={{}} className="text-muted-foreground hover:text-foreground">
              Projects
            </Link>
            {above.map((link) => (
              <span key={link.key} className="contents">
                {slash}
                {link}
              </span>
            ))}
            {slash}
            <h1 className="max-w-80 min-w-0 truncate">{project.name}</h1>
          </nav>
        )
      }
      actions={
        branch !== undefined && (
          <>
            {!isPhone && choice}
            <PageMenu branch={branch} isPhone={isPhone} />
          </>
        )
      }
    >
      {isPhone && choice}
      <ShownThing value={shown}>
        <OpenSource value={openSource}>
          {branch !== undefined &&
            (view === "settings" ? <ProjectSettings project={project} /> : <Work branch={branch} now={now} />)}
        </OpenSource>
      </ShownThing>
    </AppPage>
  );
}

function PageMenu({ branch, isPhone }: { readonly branch: Branch; readonly isPhone: boolean }) {
  const entries = useProjectMenu(branch);
  const { name } = branch.project;
  const button = { size: "icon-sm", variant: "ghost-muted", "aria-label": `More for ${name}` } as const;
  return isPhone ? (
    <Holding title={name} entries={entries}>
      {(open) => (
        <Button {...button} className="size-11" onClick={open}>
          <EllipsisIcon />
        </Button>
      )}
    </Holding>
  ) : (
    <MenuButton entries={entries()} render={<Button {...button} />}>
      <EllipsisIcon />
    </MenuButton>
  );
}

/** What goes on in it: what is inside, its conversations, and what happens by itself. */
function Work({ branch, now }: { readonly branch: Branch; readonly now: number }) {
  const { project, children, done } = branch;
  const projects = useProjects();
  const isBringing = useBringOfProject(project.id);
  const threads = useThreads();
  const subscriptions = useSubscriptions();
  const ask = useAsk();
  const { contributed } = usePlugins();
  const [showsDone, setShowsDone] = useView("done", Schema.Boolean, false);
  const isPhone = useIsPhone();
  const all = new Set([project.id, ...insideOf(projects, project.id).map(({ id }) => id)]);
  const talking = new Set(threads.filter(({ projectId }) => all.has(projectId)).map(({ id }) => id));
  const ofThem = subscriptions.filter(({ threadId }) => talking.has(threadId));
  const partsOf = (at: "project" | "project.byItself") =>
    addedAt(contributed, Blocks, at).map(({ plugin, key, thing }) => (
      <PluginBoundary key={key} plugin={plugin}>
        <thing.body project={project} />
      </PluginBoundary>
    ));
  if (isBringing && branch.older !== undefined) {
    return <Waiting />;
  }
  return (
    <>
      {isPhone && <Threads branch={branch} now={now} />}
      {/* There the menu of a project has "New project in it". One that nothing is in was likely made for that. */}
      {!(isPhone && branch.isProject && children.length + done.length === 0 && !isEmpty(branch)) && (
        <SettingsSection
          {...PARTS.inside}
          action={
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                ask({ kind: "new", parentId: project.id });
              }}
            >
              <FolderPlusIcon />
              New project inside
            </Button>
          }
        >
          {children.length + done.length === 0 && <Empty>No projects inside.</Empty>}
          {children.length > 0 && (
            <div>
              <ProjectTree branches={children} now={now} />
            </div>
          )}
          {done.length > 0 && (
            <div>
              <DoneButton
                open={showsDone}
                onToggle={() => {
                  setShowsDone(!showsDone);
                }}
              >
                {done.length} done
              </DoneButton>
              <Fold open={showsDone} className="border-t border-border/50 max-md:border-0">
                <ProjectTree branches={done} now={now} />
              </Fold>
            </div>
          )}
        </SettingsSection>
      )}
      {!isPhone && <Threads branch={branch} now={now} />}
      {partsOf("project.byItself")}
      {ofThem.length > 0 && <Events part={PARTS.events} subscriptions={ofThem} />}
      {partsOf("project")}
    </>
  );
}

/** Those that are open, then those that are settled. */
function Threads({ branch, now }: { readonly branch: Branch; readonly now: number }) {
  const { project, threads, settled } = branch;
  const navigate = useNavigate();
  const [showsSettled, setShowsSettled] = useView("settled", Schema.Boolean, false);
  return (
    <SettingsSection
      {...PARTS.threads}
      action={
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            void navigate({ to: "/projects/$projectId", params: { projectId: project.id }, search: { draft: true } });
          }}
        >
          <SquarePenIcon />
          New thread
        </Button>
      }
    >
      {isEmpty(branch) && <Empty>No threads yet.</Empty>}
      {threads.map((thread) => (
        <ThreadLine key={thread.id} branch={branch} thread={thread} now={now} />
      ))}
      {settled.length > 0 && (
        <div>
          <DoneButton
            open={showsSettled}
            onToggle={() => {
              setShowsSettled(!showsSettled);
            }}
          >
            {Plural.count(settled.length, "settled thread")}
          </DoneButton>
          <Fold
            open={showsSettled}
            className="divide-y divide-border/50 border-t border-border/50 max-md:divide-y-0 max-md:border-0"
          >
            {settled.map((thread) => (
              <ThreadLine key={thread.id} branch={branch} thread={thread} now={now} />
            ))}
          </Fold>
        </div>
      )}
    </SettingsSection>
  );
}

interface ThreadLineProps {
  readonly branch: Branch;
  readonly thread: Thread.Thread;
  readonly now: number;
}

function ThreadLine({ branch, thread, now }: ThreadLineProps) {
  const navigate = useNavigate();
  const entries = useThreadMenu(thread);
  const { id, title, updatedAt } = thread;
  const end = branch.ends[id];
  return (
    <ContextMenu entries={entries} render={<div />}>
      <SettingsRow
        id={id}
        title={title}
        icon={MessageSquareIcon}
        description={
          <>
            {end?.settledBecause !== undefined && `${end.settledBecause} · `}
            {end?.ending !== undefined && (
              <>
                <EndingWords ending={end.ending} />
                {" · "}
              </>
            )}
            {Elapsed.since(updatedAt, now)}
          </>
        }
        state={<MarkState mark={markOfThread(branch, thread)} awaited={branch.awaited[id] ?? []} />}
        onOpen={() => {
          void navigate({ to: "/threads/$threadId", params: { threadId: id } });
        }}
      />
    </ContextMenu>
  );
}
