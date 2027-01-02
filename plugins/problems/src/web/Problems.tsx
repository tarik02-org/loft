import { useZones } from "@loft/plugin/client/known";
import { useView } from "@loft/plugin/client/view";
import { ListSearch } from "@loft/plugin/kit/ListSearch";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { State } from "@loft/ui/notes";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { Select } from "@loft/ui/select";
import { SearchedContext } from "@loft/ui/settingsSearch";
import { ShownThing } from "@loft/ui/ShownThing";
import { Things } from "@loft/ui/Things";
import { useNow } from "@loft/ui/useNow";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Schema from "effect/Schema";
import { ArrowDownUpIcon, FolderPlusIcon, InfoIcon, MergeIcon } from "lucide-react";
import { useContext, useState } from "react";

import { isWaiting, ProblemId } from "../Problem.ts";
import type { ProblemLine } from "../Problem.ts";
import { useDeleteProblem, useProblems, useSeenProblems } from "../client/problems.ts";
import { BeginDialog } from "./BeginDialog.tsx";
import { useHandingEntries } from "./handing.tsx";
import { JoinDialog } from "./JoinDialog.tsx";
import { Links, labelOf } from "./ProblemDetails.tsx";
import { ProblemDialog } from "./ProblemDialog.tsx";
import { StateMark } from "./StateMark.tsx";
import { factsOf, SEVERITIES, standingOf } from "./words.ts";

const Which = Schema.Literals(["waiting", "open", "over", "all"]);
const Order = Schema.Literals(["newest", "often"]);
const Filter = Schema.Struct({ words: Schema.String, which: Which, order: Order, zone: Schema.String });
const NO_FILTER: typeof Filter.Type = { words: "", which: "open", order: "newest", zone: "" };

const IS: Readonly<Record<typeof Which.Type, (line: ProblemLine) => boolean>> = {
  waiting: isWaiting,
  open: ({ state }) => state === "open",
  over: ({ state }) => state !== "open",
  all: () => true,
};

const FILTERS = [
  ["open", "Open"],
  ["over", "Resolved"],
  ["all", "All"],
  ["waiting", "Unanswered"],
] as const;

const NOTHING: Readonly<Record<typeof Which.Type, string>> = {
  open: "No open problems",
  over: "No resolved problems",
  waiting: "No unanswered problems",
  all: "No results",
};

const isUuid = Schema.is(Schema.String.check(Schema.isUUID()));

const NONE: ReadonlyArray<ProblemLine> = [];

type Doing =
  | { readonly what: "begin"; readonly problem: Pick<ProblemLine, "id" | "title" | "zoneId"> }
  | { readonly what: "join"; readonly problem: ProblemLine };

/** What agents have reported of Loft, on a page of its own. */
export function Problems() {
  const [filter, setFilter] = useView("settings/problems", Filter, NO_FILTER);
  const searched = useContext(SearchedContext);
  const { id: cameFor } = useContext(ShownThing);
  const zones = useZones();
  const { data, error } = useProblems();
  const remove = useDeleteProblem();
  const now = useNow();
  const handing = useHandingEntries();
  const [doing, setDoing] = useState<Doing>();
  /** Somebody who came for one has it open at once, until they close it. */
  const [left, setLeft] = useState<string>();
  const all = data ?? NONE;
  const zone = zones.some(({ id }) => id === filter.zone) ? filter.zone : "";
  useSeenProblems(searched === undefined ? data : undefined, zone);

  const words = SearchWords.of(filter.words);
  const names = new Map(zones.map(({ id, name }) => [id, name]));
  const inZone = new Map<ProblemLine["zoneId"], number>();
  for (const { zoneId } of all) {
    inZone.set(zoneId, (inZone.get(zoneId) ?? 0) + 1);
  }

  const matches = all.filter((line) => {
    if (zone !== "" && line.zoneId !== zone) {
      return false;
    }
    if (words.length === 0) {
      return true;
    }
    const { id, title, tool, answer, severity, links } = line;
    return SearchWords.areIn(
      [`#${id}`, title, tool, answer, SEVERITIES[severity].name, ...links, ...links.map(labelOf)].join(" "),
      words,
    );
  });
  const listed = matches
    .filter(IS[filter.which])
    .toSorted((one, other) =>
      filter.order === "often" ? other.count - one.count || other.lastAt - one.lastAt : other.lastAt - one.lastAt,
    );
  const linked = cameFor === undefined ? undefined : all.find(({ id }) => id === cameFor);
  const shown =
    searched !== undefined ? all : linked === undefined || listed.includes(linked) ? listed : [linked, ...listed];
  const empty =
    data === undefined
      ? null
      : all.length === 0
        ? "No reports yet."
        : words.length > 0
          ? "No results"
          : NOTHING[filter.which];

  const close = () => {
    setDoing(undefined);
    setLeft(cameFor);
  };
  const isGone = data !== undefined && linked === undefined && isUuid(cameFor);
  const opened =
    searched === undefined && cameFor !== left && (linked !== undefined || isGone)
      ? ProblemId.make(cameFor ?? "")
      : undefined;
  return (
    <>
      <Things
        compact
        id={null}
        title="Problems"
        ways={[]}
        filter={
          all.length === 0 ? (
            <div className="flex justify-end px-2">
              <AboutProblems />
            </div>
          ) : (
            <ListSearch
              what="problems"
              words={filter.words}
              onWords={(next) => {
                setFilter({ ...filter, words: next });
              }}
              groups={[]}
              chosen={[]}
              onChoose={() => {}}
              end={
                <div className="ms-auto flex items-center gap-1">
                  <Select
                    aria-label="Order"
                    says={
                      <>
                        <ArrowDownUpIcon aria-hidden className="size-4" />
                        <span className="max-sm:hidden">
                          {filter.order === "newest" ? "Newest first" : "Most reports first"}
                        </span>
                      </>
                    }
                    value={filter.order}
                    options={[
                      ["newest", "Newest first"],
                      ["often", "Most reports first"],
                    ]}
                    onChange={(order) => {
                      setFilter({ ...filter, order });
                    }}
                  />
                  <AboutProblems />
                </div>
              }
            >
              {FILTERS.map(([which, label]) => (
                <Button
                  key={which}
                  size="sm"
                  variant={filter.which === which ? "secondary" : "ghost-muted"}
                  aria-pressed={filter.which === which}
                  className="px-2 text-sm"
                  onClick={() => {
                    setFilter({ ...filter, which });
                  }}
                >
                  {label} <span className="text-xs tabular-nums">{matches.filter(IS[which]).length}</span>
                </Button>
              ))}
              {zones.length > 1 && (
                <Select
                  aria-label="Zone"
                  className="max-w-48"
                  value={zone}
                  options={[["", "All zones"], ...zones.map(({ id, name }): [string, string] => [id, name])]}
                  onChange={(next) => {
                    setFilter({ ...filter, zone: next });
                  }}
                />
              )}
            </ListSearch>
          )
        }
        empty={empty}
        things={shown}
        error={error}
        keyOf={({ id }) => id}
        nameOf={({ title }) => title}
        markOf={({ state }) => (
          <StateMark state={state} className="mt-0.5 size-4 shrink-0 self-start text-muted-foreground" />
        )}
        detail={(line) =>
          [`#${line.id.slice(0, 8)}`, zones.length > 1 ? names.get(line.zoneId) : undefined, factsOf(line, now)]
            .filter(Boolean)
            .join(" · ")
        }
        state={(line) => {
          const { name, tone } = standingOf(line);
          return <State tone={tone}>{name}</State>;
        }}
        more={({ links }) => links.length > 0 && <Links links={links} />}
        removes="Delete"
        warning={() => "All reports, comments and links will be deleted too. This can't be undone."}
        onRemove={({ id }) => remove.run({ problemId: id })}
        opens={() => "look"}
        dialog={(line, onClose) => (
          <ProblemDialog
            problemId={line?.id}
            onBegin={(problem) => {
              onClose();
              setDoing({ what: "begin", problem });
            }}
            onClose={onClose}
          />
        )}
        entries={(problem) => [
          ...handing(problem),
          {
            label: "Start a project…",
            icon: FolderPlusIcon,
            onSelect: () => {
              setDoing({ what: "begin", problem });
            },
          },
          (inZone.get(problem.zoneId) ?? 0) > 1 && {
            label: "Merge into another…",
            icon: MergeIcon,
            onSelect: () => {
              setDoing({ what: "join", problem });
            },
          },
        ]}
      />
      <DialogPresence>
        {doing === undefined ? (
          opened && (
            <ProblemDialog
              problemId={opened}
              onBegin={(problem) => {
                close();
                setDoing({ what: "begin", problem });
              }}
              onClose={close}
            />
          )
        ) : doing.what === "begin" ? (
          <BeginDialog problem={doing.problem} onClose={close} />
        ) : (
          <JoinDialog problem={doing.problem} all={all} onClose={close} />
        )}
      </DialogPresence>
    </>
  );
}

function AboutProblems() {
  return (
    <Popover>
      <PopoverTrigger render={<Button size="icon-sm" variant="ghost-muted" aria-label="About Problems" />}>
        <InfoIcon aria-hidden />
      </PopoverTrigger>
      <PopoverPopup align="end" width="md" aria-label="About Problems">
        <div className="space-y-2 text-sm text-pretty">
          <p>Agents report what gets in their way in Loft or its settings.</p>
          <p>
            Your answer goes to the threads that are blocked and to agents of the zone that report the same problem
            later.
          </p>
          <p>A report changes nothing by itself, and nothing is sent outside of Loft.</p>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
