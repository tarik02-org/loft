import { sizeWords } from "@loft/client/equipment/machines";
import { allEnvironmentIds, withWords, wordsOf } from "@loft/client/equipment/ofThread";
import { queries } from "@loft/client/queries/lists";
import type { Environment as EnvRecord, EnvironmentId } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { MakerMark } from "@loft/ui/MakerMark";
import { cn } from "@loft/ui/utils";
import { makeSteady } from "@loft/utils/steady";
import { useSuspenseQueries, useSuspenseQuery } from "@tanstack/react-query";
import { CpuIcon, MemoryStickIcon, ServerIcon } from "lucide-react";
import { useState } from "react";

import { PluginMarks } from "#/components/plugins/PluginControls.tsx";

interface Sandbox extends Pick<Machine["spec"], "cpus" | "memoryMb"> {
  readonly name: string;
}

/** How large the largest one is, and how many more there are. A part that has no room is left out whole. */
function Sizes({ sandboxes, compact }: Pick<PlacesProps, "sandboxes" | "compact">) {
  const all = sandboxes.toSorted((one, other) => other.memoryMb - one.memoryMb || other.cpus - one.cpus);
  const [largest] = all;

  if (largest === undefined) {
    return null;
  }

  const { cpus, memory } = sizeWords(largest);

  return (
    <span
      role="img"
      aria-label={all.map((one) => `${one.name}, ${sizeWords(one).cpus} CPU, ${sizeWords(one).memory}`).join("; ")}
      // The first part too can only go to the line below, which is not seen, if something is before it.
      className={cn(
        compact && "text-xs tracking-tight",
        "-ms-1.5 flex h-lh min-w-0 shrink-[1000000000000] flex-wrap content-start gap-x-1.5 overflow-hidden tabular-nums before:h-lh *:flex *:h-lh *:shrink-0 *:items-center *:gap-1 *:whitespace-nowrap",
      )}
    >
      <span>
        <CpuIcon className="size-3.5" />
        {cpus}
      </span>
      <span>
        <MemoryStickIcon className="size-3.5" />
        {compact ? memory.replace(" ", "") : memory}
      </span>
      {all.length > 1 && <span>+{all.length - 1}</span>}
    </span>
  );
}

interface PlacesProps {
  readonly names: readonly string[];
  readonly sandboxes: readonly Sandbox[];
  readonly compact: boolean;
}

export function Places({ names, sandboxes, compact }: PlacesProps) {
  return (
    <>
      {names.length > 0 && (
        <span className="flex min-w-3.5 shrink-[10000] items-center gap-1 overflow-hidden">
          <ServerIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{compact ? names[0] : names.join(", ")}</span>
          {compact && names.length > 1 && (
            <>
              <span aria-hidden className="shrink-0">
                +{names.length - 1}
              </span>
              <span className="sr-only">, {names.slice(1).join(", ")}</span>
            </>
          )}
        </span>
      )}
      <Sizes sandboxes={sandboxes} compact={compact} />
    </>
  );
}

interface ResolvedPlaces {
  readonly names: readonly string[];
  readonly sandboxes: readonly Sandbox[];
}

const ENV_AND_MACHINES = [queries.environments, queries.machines] as const;
const ALL_ENV_SOURCES = [queries.threads, queries.projects, queries.environments, queries.machines] as const;

function resolvePlaces(
  environmentIds: ReadonlyArray<EnvironmentId>,
  environments: ReadonlyArray<EnvRecord>,
  machines: ReadonlyArray<Machine>,
): ResolvedPlaces {
  const places = environments
    .filter(({ id, isTurnedOff }) => isTurnedOff !== true && environmentIds.includes(id))
    .map(({ id, name, target }) => ({
      name,
      isNamed: target._tag !== "Made" || target.isNamed === true,
      spec: machines.find(({ environmentId }) => environmentId === id)?.spec,
    }));

  const names = places.flatMap(({ name, isNamed, spec }) => (isNamed || spec === undefined ? [name] : []));
  const sandboxes = places.flatMap(({ name, isNamed, spec }) =>
    isNamed || spec === undefined ? [] : [{ name, ...spec }],
  );
  return { names, sandboxes };
}

function OwnThreadEnvironment({
  thread,
  project,
  compact,
}: {
  readonly thread: Thread;
  readonly project: Project;
  readonly compact: boolean;
}) {
  const [steady] = useState(makeSteady<ResolvedPlaces>);
  const { names, sandboxes } = useSuspenseQueries({
    queries: ENV_AND_MACHINES,
    combine: ([environments, machines]) =>
      steady(
        resolvePlaces(
          withWords(project, thread.equipment ?? [], environments.data).environmentIds,
          environments.data,
          machines.data,
        ),
      ),
  });
  return <Places names={names} sandboxes={sandboxes} compact={compact} />;
}

function InheritedEnvironment({
  thread,
  project,
  compact,
}: {
  readonly thread: Thread | undefined;
  readonly project: Project;
  readonly compact: boolean;
}) {
  const [steady] = useState(makeSteady<ResolvedPlaces>);
  const { names, sandboxes } = useSuspenseQueries({
    queries: ALL_ENV_SOURCES,
    combine: ([threads, projects, environments, machines]) => {
      const known = { threads: threads.data, projects: projects.data, environments: environments.data };
      const environmentIds =
        thread === undefined
          ? allEnvironmentIds(project, known)
          : withWords(project, wordsOf(thread, known), environments.data).environmentIds;
      return steady(resolvePlaces(environmentIds, environments.data, machines.data));
    },
  });
  return <Places names={names} sandboxes={sandboxes} compact={compact} />;
}

function Environment({
  thread,
  project,
  compact,
}: {
  readonly thread: Thread | undefined;
  readonly project: Project;
  readonly compact: boolean;
}) {
  return thread !== undefined && thread.parent === null && thread.startedBy === null ? (
    <OwnThreadEnvironment thread={thread} project={project} compact={compact} />
  ) : (
    <InheritedEnvironment thread={thread} project={project} compact={compact} />
  );
}

function Model({ thread }: { readonly thread: Thread }) {
  const model = useSuspenseQuery({
    ...queries.models,
    select: (all) => all.find(({ id }) => id === thread.model),
  }).data;

  return model === undefined ? null : (
    <span role="img" aria-label={model.name} className="flex shrink-0">
      <MakerMark vendor={model.vendor} className="size-3.5" />
    </span>
  );
}

function ZoneName({ project }: { readonly project: Project }) {
  const name = useSuspenseQuery({
    ...queries.zones,
    select: (all) => all.find(({ id }) => id === project.zoneId)?.name,
  }).data;

  return name === undefined ? null : <span className="min-w-0 shrink-[1000] truncate">{name}</span>;
}

export function detailsOf(project: Project, thread: Thread | undefined) {
  return {
    environment: (compact: boolean) => <Environment thread={thread} project={project} compact={compact} />,
    model: thread !== undefined && <Model thread={thread} />,
    pullRequest: thread !== undefined && <PluginMarks thread={thread} project={project} />,
    zone: <ZoneName project={project} />,
  };
}
