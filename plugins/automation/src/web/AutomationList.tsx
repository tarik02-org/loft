import type { Project, ProjectId } from "@loft/domain/Project";
import { showHidden } from "@loft/domain/hiddenText";
import { byId, lineTo } from "@loft/domain/projectTree";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useBringThreads, useProjects, useThreads } from "@loft/plugin/client/known";
import { useFormDrafts } from "@loft/plugin/kit/FormDraft";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { homeAddress } from "@loft/ui/homeAddress";
import { Fold } from "@loft/ui/Fold";
import { Things } from "@loft/ui/Things";
import { Tip } from "@loft/ui/Tip";
import { copyText } from "@loft/ui/copying";
import { Note } from "@loft/ui/notes";
import { Switch } from "@loft/ui/switch";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import { zoneHere } from "@loft/utils/wallClock";
import { FolderKanbanIcon, HistoryIcon, LinkIcon, PlayIcon } from "lucide-react";
import { useState } from "react";

import type { Automation, Run } from "../Automation.ts";
import { useRemoveAutomation, useRunAutomation, useRuns, useTurnAutomation } from "../client/automation.ts";
import { describeNext, describeRefused, describeRun, describeTrigger } from "../client/words.ts";
import { AutomationDialog, DRAFT } from "./AutomationDialog.tsx";

const HERE = zoneHere();

interface AutomationListProps {
  /** `null` for what the page itself is about. */
  readonly id: string | null;
  readonly title: string;
  /** Nothing until they are known. */
  readonly automations: ReadonlyArray<Automation> | undefined;
  /** Why they are not. */
  readonly error: Error | null;
  /** The project whose page it is on, to which a new one belongs. */
  readonly projectId?: ProjectId;
  readonly empty: string;
}

/** What agents are asked without a person: when each runs, how that went, and all that can be done with it. */
export function AutomationList({ id, title, automations, error, projectId, empty }: AutomationListProps) {
  const projects = useProjects();
  useBringThreads(
    (automations ?? []).map(({ destination }) => (destination._tag === "Thread" ? destination.threadId : undefined)),
  );
  const threads = useThreads();
  const now = useNow();
  const goTo = useGoTo();
  const start = useStart();
  const turn = useTurnAutomation();
  const runNow = useRunAutomation();
  const remove = useRemoveAutomation();
  const drafts = useFormDrafts(
    DRAFT,
    ({ title: name = "", prompt }) => ({ title: name, detail: prompt }),
    (at) => projectId === undefined || at === projectId,
  );
  const [past, setPast] = useState<ReadonlySet<string>>(new Set());
  const known = byId(projects);
  const placeOf = (automation: Automation): ReadonlyArray<string> => {
    const { destination } = automation;
    const thread =
      destination._tag === "Thread" ? threads.find(({ id: one }) => one === destination.threadId) : undefined;
    const project = nameIn(known, automation.projectId);
    // A project is often called as what was begun with it.
    const isSaid = automation.projectId === projectId || [automation.title, thread?.title].includes(project);
    return [
      ...(isSaid ? [] : [project]),
      ...(destination._tag === "Thread" ? [`In “${thread?.title ?? "a thread"}”`] : []),
    ];
  };
  return (
    <Things
      id={id}
      title={title}
      // On the page of all of them, which is beside that of the projects.
      compact={projectId === undefined}
      empty={automations === undefined ? null : empty}
      things={automations ?? []}
      error={error ?? turn.error ?? runNow.error}
      keyOf={(automation) => automation.id}
      nameOf={(automation) => automation.title}
      detail={(automation) =>
        [
          ...placeOf(automation),
          ...(automation.looksAt === null ? [] : [showHidden(automation.looksAt)]),
          describeTrigger(automation.trigger, now, HERE),
          ...(automation.madeBy === null ? [] : ["Created by an agent"]),
        ].join(" · ")
      }
      saysOf={({ prompt }) => [prompt]}
      warning={() => "It stops running. Threads it started stay."}
      control={(automation) => (
        <Switch
          size="sm"
          aria-label={`${automation.title} is on`}
          checked={automation.isOn}
          disabled={turn.isPending}
          onCheckedChange={(checked) => {
            turn.mutate({ automationId: automation.id, isOn: checked }, { failed: SHOWN_HERE });
          }}
        />
      )}
      entries={(automation) => [
        {
          label: "Run now",
          icon: PlayIcon,
          disabled: runNow.isPending,
          onSelect: () => {
            runNow.mutate(automation.id, { failed: SHOWN_HERE });
          },
        },
        automation.lastRun !== null && {
          label: past.has(automation.id) ? "Hide earlier runs" : "Show earlier runs",
          icon: HistoryIcon,
          onSelect: () => {
            const next = new Set(past);
            if (!next.delete(automation.id)) {
              next.add(automation.id);
            }
            setPast(next);
          },
        },
        automation.projectId !== projectId && {
          label: "Open project",
          icon: FolderKanbanIcon,
          onSelect: () => {
            start(goTo.project(automation.projectId, automation.id));
          },
        },
        automation.hook !== null && {
          label: "Copy address",
          icon: LinkIcon,
          detail: "Anyone with the address can send requests",
          onSelect: () => {
            if (automation.hook !== null) {
              copyText(addressOf(automation.hook));
            }
          },
        },
      ]}
      more={(automation) => <Standing automation={automation} now={now} showsPast={past.has(automation.id)} />}
      dialog={(automation, onClose) => (
        <AutomationDialog
          {...(automation === undefined ? {} : { automation })}
          {...(projectId === undefined ? {} : { projectId })}
          onClose={onClose}
        />
      )}
      drafts={{
        all: drafts,
        dialog: (draftId, onClose) => (
          <AutomationDialog draftId={draftId} {...(projectId === undefined ? {} : { projectId })} onClose={onClose} />
        ),
      }}
      onRemove={(automation) => remove.run(automation.id)}
    />
  );
}

/** With all that it is inside of. */
const nameIn = (known: ReadonlyMap<ProjectId, Project>, id: ProjectId): string =>
  lineTo(known, id)
    .map(({ name }) => name)
    .join(" / ");

// Where Loft has no address for others, it is reached at least from where this page is.
const addressOf = ({ url, path }: NonNullable<Automation["hook"]>) => url ?? new URL(path, homeAddress()).href;

function RunLine({ run, now }: { readonly run: Run; readonly now: number }) {
  const goTo = useGoTo();
  const start = useStart();
  const { tone, text } = describeRun(run, now);
  const { threadId } = run;
  return threadId === null ? (
    <span className={cn("wrap-anywhere", tone === "error" && "text-error-foreground")}>{text}</span>
  ) : (
    <button
      type="button"
      className="cursor-pointer text-start text-foreground underline-offset-2 hover:underline"
      onClick={() => {
        start(goTo.thread(threadId));
      }}
    >
      {text}
    </button>
  );
}

interface StandingProps {
  readonly automation: Automation;
  readonly now: number;
  readonly showsPast: boolean;
}

function Standing({ automation, now, showsPast }: StandingProps) {
  const { hook, lastRun } = automation;
  const { data: runs = [], error } = useRuns(automation.id, showsPast);
  const url = hook === null ? undefined : addressOf(hook);
  const refused = describeRefused(automation, now);
  return (
    <div className="grid gap-1 pt-0.5 text-xs text-muted-foreground">
      <p className="flex flex-wrap gap-x-1.5">
        <span>{describeNext(automation, now)}</span>
        {lastRun !== null && (
          <>
            <span aria-hidden>·</span>
            <RunLine run={lastRun} now={now} />
          </>
        )}
      </p>
      <Fold open={showsPast && (runs.length > 0 || error !== null)}>
        {error !== null && <p className="text-error-foreground">{error.message}</p>}
        <ul aria-label={`Runs of ${automation.title}`} className="grid max-h-48 gap-1 overflow-y-auto border-s ps-3">
          {runs.map((run) => (
            <li key={run.id}>
              <RunLine run={run} now={now} />
            </li>
          ))}
        </ul>
      </Fold>
      {automation.isOn && automation.problem !== null && (
        <p className="wrap-anywhere text-error-foreground">{showHidden(automation.problem)}</p>
      )}
      {refused !== undefined && <p className="wrap-anywhere text-error-foreground">{refused}</p>}
      {url !== undefined && (
        <Tip says={url} whenCut>
          <code className="block w-fit max-w-full truncate rounded-sm bg-muted/60 px-1.5 py-0.5">{url}</code>
        </Tip>
      )}
      {hook !== null && hook.url === null && (
        <Note tone="quiet">
          Outside services can't reach this address. Set LOFT_ORIGIN to Loft's address on the internet.
        </Note>
      )}
    </div>
  );
}
