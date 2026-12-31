import { useProjects, useSubscriptions, useThreads } from "@loft/client/queries/lists";
import { useBranch } from "@loft/client/queries/together";
import { useBringOfProject } from "@loft/client/queries/broughtThreads";
import type * as Project from "@loft/domain/Project";
import { settingsParts, partId } from "@loft/domain/SettingsPart";
import type * as Thread from "@loft/domain/Thread";
import { insideOf } from "@loft/domain/projectTree";
import { useView } from "@loft/plugin/client/view";
import { Blocks } from "@loft/plugin/web/Blocks";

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
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  BotIcon,
  FolderIcon,
  MessagesSquareIcon,
  ShieldIcon,
  ServerIcon,
  EllipsisIcon,
  FolderPlusIcon,
  MessageSquareIcon,
  SquarePenIcon,
} from "lucide-react";
import { createContext, useContext } from "react";

import { SettingsWindow } from "#/components/settings/Settings.tsx";
import { alone, pageOf } from "#/components/settings/pages.ts";
import { ALL_SETTINGS } from "#/components/frame/SettingsLink.tsx";
import { Holding } from "#/components/phone/Holding.tsx";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { PLACE } from "#/components/settings/SettingsFields.tsx";
import { PART as APPROVER } from "#/components/permissions/ApproverInstructions.tsx";
import { PART as UNANSWERED } from "#/components/permissions/UnansweredRow.tsx";
import { PARTS as PROJECT, ProjectSettings } from "#/components/projects/ProjectSettings.tsx";
import { DoneButton, MarkState, ProjectTree } from "#/components/projects/ProjectTree.tsx";
import { EndingWords } from "#/components/sidebar/EndingWords.tsx";
import { Events } from "#/components/projects/ProjectsPage.tsx";
import { useProjectMenu, useThreadMenu } from "#/components/projects/menus.ts";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { addedAt } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";
import { everyBranch, isEmpty, markOfThread } from "@loft/client/projects/threadList";
import type { Branch } from "@loft/client/projects/threadList";

const PARTS = settingsParts({
  children: { title: "Inside", words: "subprojects projects" },
  threads: { title: "Threads" },
  events: { title: "Events" },
});

const Here = createContext<Branch | undefined>(undefined);
function useHere() {
  const branch = useContext(Here);
  if (branch === undefined) {
    throw new Error("Project settings need a project");
  }
  return branch;
}
function General() {
  const branch = useHere();
  return (
    <ProjectSettings project={branch.project} section="general">
      <Inside branch={branch} />
    </ProjectSettings>
  );
}
const pages = [
  pageOf(alone({ name: "general", title: "General", icon: FolderIcon, body: General })),
  pageOf(
    alone({
      name: "environments",
      title: "Where it works",
      icon: ServerIcon,
      body: () => <ProjectSettings project={useHere().project} section="environments" />,
    }),
  ),
  pageOf(
    alone({
      name: "agents",
      title: "Agents",
      icon: BotIcon,
      body: () => <ProjectSettings project={useHere().project} section="agents" />,
    }),
  ),
  pageOf(
    alone({
      name: "permissions",
      title: "Permissions",
      icon: ShieldIcon,
      body: () => <ProjectSettings project={useHere().project} section="permissions" />,
    }),
  ),
  pageOf(alone({ name: "events", title: "Work", icon: MessagesSquareIcon, body: Work })),
] as const;

const general = [
  PROJECT.project,
  PROJECT.name,
  PROJECT.inside,
  PROJECT.zone,
  PARTS.children,
  PLACE.settle,
  PLACE.settleWhenDone,
  PLACE.minuteWakes,
  PLACE.hourWakes,
  PLACE.startedAtOnce,
  PLACE.quiet,
];
const environments = [
  PROJECT.work,
  PROJECT.environments,
  PROJECT.folders,
  PROJECT.template,
  PROJECT.repositories,
  PROJECT.credentials,
  PLACE.templates,
  PLACE.coolAfterMinutes,
  PLACE.archiveAfterDays,
  PLACE.deleteAfterDays,
  PLACE.longestRunHours,
  PLACE.atOnce,
];
const permissions = [PLACE.level, UNANSWERED, APPROVER];

/** A link from before there were pages, or one to the source of a setting. */
function sectionOf(row: string, branch: Branch, fromSettings: boolean) {
  if (environments.some(({ id }) => id === row)) {
    return "environments";
  }
  if (permissions.some(({ id }) => id === row) || row === partId("rules")) {
    return "permissions";
  }
  if (
    general.some(({ id }) => id === row) ||
    everyBranch([...branch.children, ...branch.done]).some(({ project }) => project.id === row)
  ) {
    return "general";
  }
  if (row === PARTS.events.id || row === PARTS.threads.id) {
    return "events";
  }
  return fromSettings || row.startsWith("part:") || row.startsWith("plugin ") ? "agents" : "events";
}

interface ProjectModalProps {
  readonly project: Project.Project;
  readonly section: string | undefined;
  readonly row: string | undefined;
  readonly fromSettings: boolean;
  readonly onClose: () => void;
}
export function ProjectModal({ project, section, row, fromSettings, onClose }: ProjectModalProps) {
  const branch = useBranch(project.id, useNow());
  const openSource = useOpenSource();
  const isPhone = useIsPhone();
  if (branch === undefined) {
    return null;
  }
  const name = section ?? (row === undefined ? ALL_SETTINGS : sectionOf(row, branch, fromSettings));
  const page = pages.find((one) => one.name === name) ?? pages[0];
  return (
    <Here value={branch}>
      <OpenSource value={openSource}>
        <SettingsWindow
          project={project}
          section={name}
          current={page.name}
          row={row}
          onClose={onClose}
          groups={[{ pages }]}
          searchedPages={pages}
          page={page}
          actions={<PageMenu branch={branch} isPhone={isPhone} />}
        />
      </OpenSource>
    </Here>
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

function Inside({ branch }: { readonly branch: Branch }) {
  const { project, children, done } = branch;
  const now = useNow();
  const ask = useAsk();
  const [showsDone, setShowsDone] = useView(`done ${project.id}`, Schema.Boolean, false);
  const shown = useContext(ShownThing);
  const open = showsDone || everyBranch(done).some((one) => one.project.id === shown.id);
  return (
    <SettingsSection
      {...PARTS.children}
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
            open={open}
            onToggle={() => {
              setShowsDone(!showsDone);
            }}
          >
            {done.length} done
          </DoneButton>
          <Fold open={open} className="border-t border-border/50 max-md:border-0">
            <ProjectTree branches={done} now={now} />
          </Fold>
        </div>
      )}
    </SettingsSection>
  );
}
function Work() {
  const branch = useHere();
  const { project } = branch;
  const now = useNow();
  const projects = useProjects();
  const isBringing = useBringOfProject(project.id);
  const threads = useThreads();
  const subscriptions = useSubscriptions();

  const { contributed } = usePlugins();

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
      <Threads branch={branch} now={now} />
      {partsOf("project.byItself")}
      <Events part={PARTS.events} subscriptions={ofThem} />
      {partsOf("project")}
    </>
  );
}

/** Those that are open, then those that are settled. */
function Threads({ branch, now }: { readonly branch: Branch; readonly now: number }) {
  const { project, threads, settled } = branch;
  const navigate = useNavigate();
  const [showsSettled, setShowsSettled] = useView(`settled ${project.id}`, Schema.Boolean, false);
  const shown = useContext(ShownThing);
  const open = showsSettled || settled.some(({ id }) => id === shown.id);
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
            open={open}
            onToggle={() => {
              setShowsSettled(!showsSettled);
            }}
          >
            {Plural.count(settled.length, "settled thread")}
          </DoneButton>
          <Fold
            open={open}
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
