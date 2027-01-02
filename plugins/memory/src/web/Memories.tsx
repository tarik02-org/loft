import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useEnvironments, useProjects, useZones } from "@loft/plugin/client/known";
import { useView } from "@loft/plugin/client/view";
import { ListSearch } from "@loft/plugin/kit/ListSearch";
import { ModelOptionRow } from "@loft/plugin/kit/OptionRows";
import { ShownThing } from "@loft/ui/ShownThing";
import { Things } from "@loft/ui/Things";
import { Select } from "@loft/ui/select";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { SearchedContext } from "@loft/ui/settingsSearch";
import { useNow } from "@loft/ui/useNow";
import { useSettledDown } from "@loft/ui/useSettledDown";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Schema from "effect/Schema";
import { NotebookPenIcon, PinIcon, PinOffIcon } from "lucide-react";
import { useContext } from "react";

import { DREAM, MemoryType, scopeKey } from "../Memory.ts";
import type { MemoryLine } from "../Memory.ts";
import { useApplyMemories, useMemories, usePinMemory } from "../client/memory.ts";
import { Dream, DreamState } from "./Dream.tsx";
import { MemoryDialog } from "./MemoryDialog.tsx";
import { MemoryHistory } from "./MemoryHistory.tsx";
import { PARTS } from "./parts.ts";
import { TYPES, TYPE_OPTIONS, isOnProjectPage, placeName, placeOptions } from "./places.ts";

const Filter = Schema.Struct({
  words: Schema.String,
  /** A place by its key; any if it is empty. */
  place: Schema.String,
  type: Schema.Union([MemoryType, Schema.Literal("")]),
});
const NO_FILTER: typeof Filter.Type = { words: "", place: "", type: "" };

/** What agents remember between threads, but for what is on the pages of projects. */
export function Memories() {
  const [filter, setFilter] = useView("settings/memory", Filter, NO_FILTER);
  const searched = useContext(SearchedContext);
  const wanted = searched === undefined ? filter.words.trim() : searched.words.join(" ");
  const asked = useSettledDown(wanted);
  // The server looks into their texts too, which are not here.
  const found = useMemories(asked);
  const lists = { zones: useZones(), projects: useProjects(), environments: useEnvironments() };
  const { id: cameFor } = useContext(ShownThing);
  const everything = useMemories("");
  const known = everything.data ?? [];
  // Those of projects are among what a search has found, and there for who came for one of them.
  const all = known.filter(
    ({ id, scope }) => searched !== undefined || id === cameFor || !isOnProjectPage(scope, lists.projects),
  );
  const apply = useApplyMemories();
  const pin = usePinMemory();
  const now = useNow();
  const places = new Set(all.map(({ scope }) => scopeKey(scope)));
  // One that has no memory any more cannot be chosen, and must not hide the rest.
  const place = places.has(filter.place) ? filter.place : "";
  const here = new Set(all.map(({ id }) => id));
  const answered = new Set(found.isPlaceholderData || asked !== wanted ? [] : found.data?.map(({ id }) => id));
  const listed = (found.data ?? []).filter(
    ({ id, scope, type }) =>
      here.has(id) && (place === "" || scopeKey(scope) === place) && (filter.type === "" || type === filter.type),
  );
  // One that somebody came for is shown whatever they have looked for before.
  const shown =
    searched === undefined
      ? [...all.filter(({ id }) => id === cameFor && !listed.some((one) => one.id === id)), ...listed]
      : all;
  return (
    <>
      <Things
        compact
        id={null}
        title="Memory"
        description="What agents saved for later threads."
        learnMore="Each agent sees only memories that apply where it works: everywhere, or in a certain zone, repository or environment. Project memories are on the project's page."
        filter={
          all.length > 0 && (
            <ListSearch
              what="memories"
              words={filter.words}
              onWords={(words) => {
                setFilter({ ...filter, words });
              }}
              groups={[]}
              chosen={[]}
              onChoose={() => {}}
            >
              <Select
                aria-label="Where they apply"
                className="max-w-56"
                value={place}
                options={[
                  ["", "All places"],
                  ...placeOptions(
                    all.map(({ scope }) => scope),
                    lists,
                  ),
                ]}
                onChange={(next) => {
                  setFilter({ ...filter, place: next });
                }}
              />
              <Select
                aria-label="Kind"
                value={filter.type}
                options={[["", "All kinds"], ...TYPE_OPTIONS.map(({ id, name }) => [id, name] as const)]}
                onChange={(type) => {
                  setFilter({ ...filter, type });
                }}
              />
            </ListSearch>
          )
        }
        empty={everything.data === undefined ? null : all.length > 0 ? "No results" : "No memories yet."}
        things={shown}
        error={everything.error ?? found.error ?? pin.error}
        keyOf={({ id }) => id}
        nameOf={({ name }) => name}
        detail={({ description }) => description}
        warning={() => "Agents will no longer know this. You can undo it in the history below."}
        markOf={({ isPinned }) =>
          isPinned ? (
            <PinIcon aria-label="Pinned" className="size-4 shrink-0 fill-current" />
          ) : (
            <NotebookPenIcon aria-hidden className="size-4 shrink-0" />
          )
        }
        entries={({ id, isPinned }) => [
          {
            label: isPinned ? "Unpin" : "Pin",
            icon: isPinned ? PinOffIcon : PinIcon,
            ...(isPinned ? {} : { detail: "Agents see it first" }),
            disabled: pin.isPending,
            onSelect: () => {
              pin.mutate({ memoryId: id, isPinned: !isPinned }, { failed: SHOWN_HERE });
            },
          },
        ]}
        wordsOf={(memory) => factsOf(memory, lists, now)}
        isFound={({ id }) => answered.has(id)}
        opens={() => "look"}
        more={(memory) => <p className="pt-0.5 text-xs text-faint-foreground">{factsOf(memory, lists, now)}</p>}
        dialog={(memory, onClose) => <MemoryDialog memoryId={memory?.id} onClose={onClose} />}
        onRemove={({ id, version, name }) =>
          apply.run({ message: `Delete ${name}`, changes: [{ _tag: "Delete", id, version }] })
        }
      />
      <SettingsSection {...PARTS.tidying}>
        <SettingsRow {...PARTS.dream} control={<Dream />}>
          <DreamState />
        </SettingsRow>
        <ModelOptionRow name={DREAM.name} part={PARTS.model} />
      </SettingsSection>
      <MemoryHistory part={PARTS.history} />
    </>
  );
}

const factsOf = (
  { type, scope, changedAt, readCount, isByAgent }: MemoryLine,
  names: Parameters<typeof placeName>[1],
  now: number,
): string => {
  return [
    placeName(scope, names),
    TYPES[type],
    `${isByAgent ? "By an agent" : "By you"} ${Elapsed.ago(changedAt, now)}`,
    readCount === 0 ? "Not read yet" : readCount === 1 ? "Read once" : `Read ${readCount} times`,
  ].join(" · ");
};
