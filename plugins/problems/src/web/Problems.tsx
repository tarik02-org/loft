import { useZones } from "@loft/plugin/client/known";
import { useView } from "@loft/plugin/client/view";
import { DialogPresence } from "@loft/ui/dialogs";
import { State } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { ListFilter } from "@loft/ui/settingsLayout";
import { SearchedContext } from "@loft/ui/settingsSearch";
import { ShownThing } from "@loft/ui/ShownThing";
import { Things } from "@loft/ui/Things";
import { useNow } from "@loft/ui/useNow";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Schema from "effect/Schema";
import { FolderPlusIcon, MergeIcon } from "lucide-react";
import { useContext, useState } from "react";

import { isWaiting } from "../Problem.ts";
import type { ProblemLine } from "../Problem.ts";
import { useDeleteProblem, useProblems, useSeenProblems } from "../client/problems.ts";
import { BeginDialog } from "./BeginDialog.tsx";
import { JoinDialog } from "./JoinDialog.tsx";
import { Links } from "./ProblemDetails.tsx";
import { ProblemDialog } from "./ProblemDialog.tsx";
import { factsOf, standingOf } from "./words.ts";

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
  const [doing, setDoing] = useState<Doing>();
  const all = data ?? NONE;
  const zone = zones.some(({ id }) => id === filter.zone) ? filter.zone : "";
  useSeenProblems(searched === undefined ? data : undefined, zone);

  const words = SearchWords.of(filter.words);
  const listed = all
    .filter(
      (line) =>
        (zone === "" || line.zoneId === zone) &&
        (words.length === 0 ? IS[filter.which](line) : SearchWords.areIn(`${line.title} ${line.tool ?? ""}`, words)),
    )
    .toSorted((one, other) =>
      filter.order === "often" ? other.count - one.count || other.lastAt - one.lastAt : other.lastAt - one.lastAt,
    );
  const shown =
    searched === undefined
      ? [...all.filter(({ id }) => id === cameFor && !listed.some((one) => one.id === id)), ...listed]
      : all;
  const close = () => {
    setDoing(undefined);
  };
  return (
    <>
      <Things
        id={null}
        title="Problems"
        description="What agents say gets in their way in Loft or its settings."
        learnMore="Your answer goes to the threads that are blocked, and to every agent of the zone that reports the same later. Reports change nothing by themselves, and nothing is sent outside of Loft."
        ways={[]}
        filter={
          all.length > 0 && (
            <ListFilter
              label="Search problems"
              value={filter.words}
              onChange={(next) => {
                setFilter({ ...filter, words: next });
              }}
            >
              <Select
                aria-label="Which"
                value={filter.which}
                options={[
                  ["waiting", `Unanswered (${all.filter(isWaiting).length})`],
                  ["open", "Open"],
                  ["over", "Closed"],
                  ["all", "All"],
                ]}
                onChange={(which) => {
                  setFilter({ ...filter, which });
                }}
              />
              <Select
                aria-label="Order"
                value={filter.order}
                options={[
                  ["newest", "Newest first"],
                  ["often", "Most reports first"],
                ]}
                onChange={(order) => {
                  setFilter({ ...filter, order });
                }}
              />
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
            </ListFilter>
          )
        }
        empty={data === undefined ? null : all.length > 0 ? "No results" : "No reports yet."}
        things={shown}
        error={error}
        keyOf={({ id }) => id}
        nameOf={({ title }) => title}
        detail={(line) => factsOf(line, now)}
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
          {
            label: "Start a project…",
            icon: FolderPlusIcon,
            onSelect: () => {
              setDoing({ what: "begin", problem });
            },
          },
          all.some(({ id, zoneId }) => id !== problem.id && zoneId === problem.zoneId) && {
            label: "Merge into another…",
            icon: MergeIcon,
            onSelect: () => {
              setDoing({ what: "join", problem });
            },
          },
        ]}
      />
      <DialogPresence>
        {doing === undefined ? undefined : doing.what === "begin" ? (
          <BeginDialog problem={doing.problem} onClose={close} />
        ) : (
          <JoinDialog problem={doing.problem} all={all} onClose={close} />
        )}
      </DialogPresence>
    </>
  );
}
