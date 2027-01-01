import { levelNamed } from "@loft/domain/Level";
import { LevelId } from "@loft/domain/LevelId";
import { Effort } from "@loft/domain/Model";
import { Chosen } from "@loft/domain/Profile";
import { NewPlace } from "@loft/domain/Project";
import type { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import type { NotDone } from "@loft/plugin/client/NotDone";
import { notDone } from "@loft/plugin/client/NotDone";
import {
  useBringOfProject,
  useEnvironments,
  useLevels,
  useProjects,
  useThreads,
  useVisibleLevels,
} from "@loft/plugin/client/known";
import type { WorkWith, WorkFieldsProps } from "@loft/plugin/kit/WorkFields";
import { Labeled, OneOf } from "@loft/ui/fields";
import { LevelIcon, LevelName } from "@loft/ui/LevelIcon";
import { Select } from "@loft/ui/select";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useState } from "react";
import type { ReactNode } from "react";

import type { Destination } from "../Automation.ts";

const AS_THERE = "";
/** Where the message goes. */
type Place = Destination["_tag"];

/** What is chosen of it in a form. */
export const ChosenDestination = Schema.Struct({
  place: Schema.Literals(["NewProject", "NewThread", "Thread"]),
  threadId: Schema.optionalKey(ThreadId),
  /** Those that somebody has chosen; without any it is with those of the project. */
  environmentIds: Schema.optionalKey(NewPlace.fields.environmentIds),
  level: Schema.optionalKey(LevelId),
  work: Schema.optionalKey(Schema.Struct({ model: Chosen, effort: Schema.NullOr(Effort) })),
});

interface DestinationOptions {
  /** What a new one was begun with. */
  readonly before: typeof ChosenDestination.Type | undefined;
  /** Without one, that of a new automation. */
  readonly destination: Destination | undefined;
  /** The project that the automation is in now, with none for a new one each time. */
  readonly projectId: ProjectId | null;
  /** The thread it is made from, which it may go on in. */
  readonly threadId: ThreadId | undefined;
}

/** What a thread works with, for another one to work with the same. */
const workOf = ({ model, effort, profile }: Thread): WorkWith =>
  profile === undefined || profile.id === null ? { model, effort } : { model: { profile: profile.id }, effort: null };

/** Where an automation does its work, and with what: a part of its form. */
export function useDestination({ before, destination, projectId, threadId }: DestinationOptions) {
  useBringOfProject(projectId);
  const threads = useThreads();
  const made = useLevels();
  const visible = useVisibleLevels();
  const [level, setLevel] = useState(
    destination === undefined || destination._tag === "Thread" ? before?.level : destination.level,
  );
  const chosenLevel = level === undefined ? undefined : levelNamed(made, level);
  const environments = useEnvironments();
  const project = useProjects().find(({ id }) => id === projectId);
  const [place, setPlace] = useState<Place>(
    destination?._tag ?? before?.place ?? (threadId === undefined ? "NewProject" : "Thread"),
  );
  const [chosenThread, setThread] = useState(
    destination?._tag === "Thread" ? destination.threadId : (before?.threadId ?? threadId),
  );
  /** Those it can go on in. */
  const own = threads.filter((thread) => thread.projectId === projectId && thread.parent === null);
  const thread = own.find(({ id }) => id === chosenThread) ?? own[0];
  const places: ReadonlyArray<{ readonly id: Place; readonly name: string }> = [
    { id: "NewProject", name: "New project each time" },
    ...(projectId === null ? [] : [{ id: "NewThread" as const, name: "New thread each time" }]),
    ...(own.length === 0 ? [] : [{ id: "Thread" as const, name: "The same thread" }]),
  ];
  const at = places.some(({ id }) => id === place) ? place : "NewProject";
  const [chosenIds, setEnvironmentIds] = useState(
    destination?._tag === "NewProject"
      ? destination.environmentIds
      : // Some may be gone by now.
        before?.environmentIds?.filter((id) => environments.some((one) => one.id === id)),
  );
  const environmentIds = chosenIds ?? project?.environmentIds ?? [];
  const [chosen, setChosen] = useState<WorkWith | undefined>(
    destination === undefined || destination._tag === "Thread"
      ? (before?.work ?? (thread && workOf(thread)))
      : { model: destination.model, effort: destination.effort },
  );
  const work: Pick<WorkFieldsProps, "projectId" | "chosen" | "onChoose" | "environments"> = {
    projectId,
    chosen,
    onChoose: ({ model, effort }) => {
      setChosen({ model, effort });
    },
    environments: at === "NewProject" ? { ids: environmentIds, onChange: setEnvironmentIds } : undefined,
  };
  return {
    chosen: {
      place,
      ...(chosenThread === undefined ? {} : { threadId: chosenThread }),
      ...(chosenIds === undefined ? {} : { environmentIds: chosenIds }),
      ...(level === undefined ? {} : { level }),
      ...(chosen === undefined ? {} : { work: chosen }),
    } satisfies typeof ChosenDestination.Type,
    /** For the fields of the app. */
    work,
    /** By what these say. */
    destinationWith: (known: WorkWith | undefined): Effect.Effect<Destination, NotDone> => {
      if (at === "Thread" && thread !== undefined) {
        return Effect.succeed({ _tag: "Thread", threadId: thread.id });
      }
      if (known === undefined) {
        return notDone("Choose a model");
      }
      const more = { ...known, ...(level === undefined ? {} : { level }) };
      return Effect.succeed(
        at === "NewThread" ? { _tag: "NewThread", ...more } : { _tag: "NewProject", environmentIds, ...more },
      );
    },
    /** With the fields of the app where it works with something of its own. */
    fieldsWith: (fields: ReactNode) => (
      <>
        {places.length > 1 && <OneOf label="Where" options={places} value={at} onChange={setPlace} />}
        {at === "Thread" ? (
          own.length > 1 && (
            <Labeled label="Thread">
              <Select
                value={thread?.id ?? null}
                options={own.map(({ id, title }) => [id, title] as const)}
                onChange={setThread}
              />
            </Labeled>
          )
        ) : (
          <>
            {fields}
            <Labeled label="Permission level">
              <Select<LevelId | typeof AS_THERE>
                value={chosenLevel?.id ?? AS_THERE}
                says={chosenLevel === undefined ? undefined : <LevelName level={chosenLevel} />}
                options={[
                  [AS_THERE, "Default of the project"],
                  ...visible.map(({ id, name }) => [id, name, <LevelIcon key={id} level={id} />] as const),
                ]}
                onChange={(next) => {
                  setLevel(next === AS_THERE ? undefined : next);
                }}
              />
            </Labeled>
          </>
        )}
      </>
    ),
  };
}
