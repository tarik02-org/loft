import type { NewPlace, ProjectId } from "@loft/domain/Project";
import { notDone } from "@loft/plugin/client/NotDone";
import { useProjects, useZoneForNew } from "@loft/plugin/client/known";
import type { WorkWith } from "@loft/plugin/kit/WorkFields";
import { ProjectField, WorkFields } from "@loft/plugin/kit/WorkFields";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { FieldGroup, OneOf } from "@loft/ui/fields";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Plural from "@loft/utils/Plural";
import { wakeTime, zoneHere } from "@loft/utils/wallClock";
import * as Effect from "effect/Effect";
import { useState } from "react";

import type { DreamPlan, Dreams } from "../Dream.ts";
import { DREAM, DREAM_PROMPT } from "../Memory.ts";
import { useDreamable, useDreamAt, useDreamEverywhere, useDreams, usePlanDreams } from "../client/memory.ts";
import { useRegularly } from "./regularly.ts";

const WHERE = [
  { id: "all", name: "Everything that has changed" },
  { id: "one", name: "One place" },
] as const;
type Where = (typeof WHERE)[number]["id"];

interface DreamDialogProps {
  readonly onClose: () => void;
}

const NOWHERE: NewPlace = { parentId: null, environmentIds: [] };

/** Has agents tidy memories now. */
function StartDialog({ onClose }: DreamDialogProps) {
  const goTo = useGoTo();
  const zoneForNew = useZoneForNew();
  const projects = useProjects();
  const { data: count, error } = useDreamable();
  const everywhere = useDreamEverywhere();
  const at = useDreamAt();
  const [where, setWhere] = useState<Where>("all");
  const [place, setPlace] = useState(NOWHERE);
  const [chosen, setChosen] = useState<WorkWith>();
  const isAll = where === "all";
  const choose = (parentId: ProjectId | null) => {
    setPlace({ parentId, environmentIds: projects.find(({ id }) => id === parentId)?.environmentIds ?? [] });
  };
  return (
    <WorkFields
      projectId={isAll ? null : place.parentId}
      chosen={chosen}
      option={DREAM.name}
      onChoose={setChosen}
      environments={
        isAll
          ? undefined
          : {
              ids: place.environmentIds,
              onChange: (environmentIds) => {
                setPlace({ ...place, environmentIds });
              },
            }
      }
    >
      {({ fields, work }) => (
        <FormDialog
          title="Dream"
          description="Agents merge and correct memories, and ask before they delete any."
          action="Start"
          onClose={onClose}
          onSubmit={() => {
            if (work === undefined) {
              return notDone("Choose a model");
            }
            if (!isAll) {
              const there = place.parentId === null ? { ...place, zoneId: zoneForNew() } : place;
              return Effect.flatMap(at.run({ place: there, work }), goTo.thread);
            }
            return Effect.flatMap(everywhere.run(work), (begun) =>
              begun === 0 ? notDone("Nothing has changed since the last time") : Effect.void,
            );
          }}
        >
          <OneOf
            label="Where"
            options={WHERE}
            value={where}
            onChange={setWhere}
            hint={
              !isAll
                ? "All memories that apply there, including global ones."
                : error !== null
                  ? error.message
                  : count === undefined
                    ? "…"
                    : count === 0
                      ? "Nothing has changed since the last time."
                      : `${Plural.count(count, "place")}, each with its own agent.`
            }
          />
          {!isAll && (
            <FieldGroup label="Memories of">
              <ProjectField none="No project" value={place.parentId} onChange={choose} />
            </FieldGroup>
          )}
          {fields}
        </FormDialog>
      )}
    </WorkFields>
  );
}

const TIMES = [
  { id: "night", name: "Every night" },
  { id: "week", name: "Every week" },
  { id: "never", name: "Never" },
] as const satisfies ReadonlyArray<{ readonly id: DreamPlan["every"] | "never"; readonly name: string }>;

interface PlanDialogProps extends DreamDialogProps {
  readonly plan: DreamPlan | null;
  /** Without it, nothing has one place done again and again. */
  readonly onOne: (() => void) | undefined;
}

/** Has them do it by themselves. */
function PlanDialog({ plan, onOne, onClose }: PlanDialogProps) {
  const save = usePlanDreams();
  const [every, setEvery] = useState<(typeof TIMES)[number]["id"]>(plan?.every ?? "night");
  return (
    <FormDialog
      title="Schedule Dream"
      onClose={onClose}
      onSubmit={() => save.run(every === "never" ? null : { every, timeZone: zoneHere() })}
    >
      {onOne !== undefined && (
        <OneOf
          label="Where"
          options={WHERE}
          value="all"
          onChange={(where) => {
            if (where === "one") {
              onOne();
            }
          }}
        />
      )}
      <OneOf label="When" options={TIMES} value={every} onChange={setEvery} />
    </FormDialog>
  );
}

/** What it does and will do, for the row. */
function dreamWords({ plan, nextAt, lastAt, working, waiting, problem }: Dreams, now: number): string {
  return [
    ...(plan === null
      ? []
      : [
          plan.every === "night" ? "Every night" : "Every week",
          ...(nextAt === null ? [] : [`next ${wakeTime(nextAt, now)}`]),
        ]),
    ...(lastAt === null ? [] : [`last ${Elapsed.ago(lastAt, now)}`]),
    ...(working === 0 ? [] : [`${working} at work`]),
    ...(waiting === 0 ? [] : [`${waiting} to follow`]),
    ...(problem === null ? [] : [problem]),
  ].join(" · ");
}

export function DreamState() {
  const { data } = useDreams();
  const now = useNow();
  const words = data === undefined ? "" : dreamWords(data, now);
  return words === "" ? null : <p className="pt-0.5 text-xs text-muted-foreground">{words}</p>;
}

/** Has agents tidy memories: now, or by themselves. */
export function Dream() {
  const regularly = useRegularly();
  const { data } = useDreams();
  const [open, setOpen] = useState<"now" | "plan" | "one">();
  const onClose = () => {
    setOpen(undefined);
  };
  return (
    <>
      <Button
        size="xs"
        variant="ghost-muted"
        disabled={data === undefined}
        onClick={() => {
          setOpen("plan");
        }}
      >
        Schedule…
      </Button>
      <Button
        size="xs"
        variant="outline"
        onClick={() => {
          setOpen("now");
        }}
      >
        Start…
      </Button>
      <DialogPresence>
        {open === "now" ? (
          <StartDialog onClose={onClose} />
        ) : open === "plan" ? (
          <PlanDialog
            plan={data?.plan ?? null}
            onOne={
              regularly &&
              (() => {
                setOpen("one");
              })
            }
            onClose={onClose}
          />
        ) : open === "one" && regularly !== undefined ? (
          <regularly.Dialog title="Dream" prompt={DREAM_PROMPT} model={DREAM.name} onClose={onClose} />
        ) : undefined}
      </DialogPresence>
    </>
  );
}
