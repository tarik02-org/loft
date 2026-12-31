import type { Command, Offer } from "@loft/plugin/client/Command";
import type { Thread } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as SearchWords from "@loft/utils/SearchWords";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { fewCommands, findCommands } from "#/commands/groups.ts";
import type { Listed } from "#/commands/offers.ts";
import { useKeptSearch } from "#/finding/keptSearch.ts";
import type { KeptSearch } from "#/finding/keptSearch.ts";
import { useShownZone } from "#/finding/shownZone.ts";
import { firstOf, leadOf, sectionsOf, settledIn, threadList } from "#/projects/threadList.ts";
import { useBringThreads } from "#/queries/broughtThreads.ts";
import { useGroups } from "#/queries/lists.ts";
import { useFound } from "#/queries/search.ts";
import { useWorkLists } from "#/queries/together.ts";
import { findProjects, findTitles, projectsFor, resultsOf } from "#/search/search.ts";
import type { Result, SearchFilters } from "#/search/search.ts";
import { findSettings } from "#/search/settingsSearch.ts";
import type { SettingsFound } from "#/search/settingsSearch.ts";
import { besideTitles, firstOf as firstTarget, kindsFor, targetsOf } from "#/search/targets.ts";
import type { AllFound, Target } from "#/search/targets.ts";
import { wantedInThread } from "#/thread/wanted.ts";

const RECENT = 30;
/** So few of each, as what was said is below them. */
const MOST_COMMANDS = 3;
const MOST_SETTINGS = 3;
/** What stands before what to do, where nothing else is looked for. */
const FOR_COMMANDS = ">";

/** What somebody looks for in all there is, by words and filters. */
export function useSearching(isForCommands: boolean) {
  const lists = { ...useWorkLists(), groups: useGroups() };
  const [kept, setKept] = useKeptSearch();
  /** The row that somebody has gone to. */
  const [highlighted, setHighlighted] = useState<string>();
  /** What to do, with the sign before it. It is not kept, as what was looked for is. */
  const [toDo, setToDo] = useState(isForCommands ? FOR_COMMANDS : undefined);
  /** The words that somebody pressed Enter for before their answer was there. */
  const awaited = useRef<string>(undefined);
  const words = toDo ?? kept.words;
  const isToDo = toDo !== undefined;
  const shown = useShownZone();
  /** What somebody has said here in place of the zone that the window shows. */
  const [zoneHere, setZoneHere] = useState<ZoneId | null>();
  const zoneId = zoneHere === undefined ? (shown?.id ?? kept.zoneId) : zoneHere;
  // One that was removed meanwhile would leave nothing, and could not be seen.
  const filters: SearchFilters = {
    ...kept,
    projectId: lists.groups.some(({ id }) => id === kept.projectId) ? kept.projectId : null,
    zoneId: lists.zones.length > 1 && lists.zones.some(({ id }) => id === zoneId) ? zoneId : null,
  };
  const change = (next: Partial<KeptSearch>) => {
    awaited.current = undefined;
    setKept((current) => ({ ...current, ...next }));
    setHighlighted(undefined);
  };
  return {
    lists,
    words,
    /** Whether only commands are looked for. */
    isToDo,
    isSearching: !isToDo && words.trim() !== "",
    /** What the server is to be asked, once somebody pauses. */
    toAsk: isToDo ? "" : words.trim(),
    filters,
    /** Has the best answer to these words chosen once it is there. */
    awaitAnswer: () => {
      awaited.current = words.trim();
    },
    /** Whether somebody waits for that, who does from now on no more. */
    takeAwaited: (): boolean => {
      const isAwaited = awaited.current === words.trim();
      awaited.current = undefined;
      return isAwaited;
    },
    highlighted,
    setHighlighted,
    type: (typed: string) => {
      const isNowToDo = typed.startsWith(FOR_COMMANDS);
      setToDo(isNowToDo ? typed : undefined);
      change(isNowToDo ? {} : { words: typed });
    },
    filter: (next: SearchFilters) => {
      if (next.zoneId !== filters.zoneId) {
        setZoneHere(next.zoneId);
      }
      // The zone of the window is not what this person last searched in.
      change(shown === undefined ? next : { ...next, zoneId: kept.zoneId });
    },
  };
}

const listed = (all: ReadonlyArray<Command & { readonly offer: Offer }>): ReadonlyArray<Listed> =>
  all.map(({ offer, ...command }) => ({ command, offer }));

const NOTHING_FOUND = { projects: [], threads: [], commands: [], settings: [], results: [] };

interface FindingOptions<Entry extends SettingsFound> {
  readonly searching: ReturnType<typeof useSearching>;
  /** `toAsk` of it, once somebody has paused. */
  readonly asked: string;
  /** Those that could be done when the search was opened. */
  readonly commands: ReadonlyArray<Listed>;
  readonly entries: ReadonlyArray<Entry>;
  readonly now: number;
  /** Goes to what somebody has chosen, or does it. */
  readonly onChoose: (target: Target<Entry>) => void;
}

/** What there is of it: threads, what was said in them, projects, what can be done now, and the settings. Without words, the last threads. */
export function useAllFound<Entry extends SettingsFound>({
  searching,
  asked,
  commands,
  entries,
  now,
  onChoose,
}: FindingOptions<Entry>) {
  const { lists, words, isToDo, isSearching, filters, awaitAnswer, takeAwaited, highlighted, setHighlighted } =
    searching;
  const { who } = filters;
  const projectIds = projectsFor(filters, lists.projects, settledIn(sectionsOf(lists, now)));
  const { data, error, isFetching, isPlaceholderData } = useFound({
    words: asked,
    ...(who === null ? {} : { who }),
    ...(projectIds === undefined ? {} : { projectIds }),
  });
  const recent =
    isSearching || isToDo
      ? []
      : threadList(lists, "")
          .filter(({ project }) => projectIds?.includes(project.id) !== false)
          .slice(0, RECENT)
          .flatMap((entry) => firstOf(entry)?.id ?? leadOf(entry) ?? []);
  const found = isSearching ? (data?.threads ?? []) : [];
  const isBringing = useBringThreads([...recent, ...found.map(({ threadId }) => threadId)]);
  /** Whether what was said is still that of other words, or of another filter. */
  const isBefore = isSearching && (isPlaceholderData || isBringing || asked !== words.trim());
  const offered = commands.map(({ command, offer }) => ({ ...command, offer }));
  // What is said of who said it is not said of titles.
  const threads = isSearching && who === null ? findTitles(lists.projects, lists.threads, words, projectIds) : [];
  const all: AllFound<Entry> = isToDo
    ? { ...NOTHING_FOUND, commands: listed(findCommands(offered, words.slice(FOR_COMMANDS.length))) }
    : isSearching
      ? {
          projects: findProjects(lists.projects, lists.threads, words, projectIds),
          threads,
          commands: listed(fewCommands(offered, words, MOST_COMMANDS)),
          settings: findSettings(entries, words)
            .filter(({ page, kind }) => page !== "projects" || kind !== "thing")
            .slice(0, MOST_SETTINGS),
          results: besideTitles(resultsOf(lists.threads, { threads: found }), threads),
        }
      : {
          ...NOTHING_FOUND,
          results: resultsOf(lists.threads, {
            threads: recent.map((threadId) => ({ threadId, isNamed: false, hits: [], more: 0 })),
          }),
        };
  const kinds = kindsFor(all, isToDo ? "" : words);
  const targets = targetsOf(all, kinds);
  const at = targets.findIndex(({ key }) => key === highlighted);
  const index = at === -1 ? firstTarget(targets) : at;
  const chosen = targets[index];

  const choose = (target: Target<Entry>) => {
    if (target._tag === "Said" && target.result.hit !== undefined) {
      const { thread, hit } = target.result;
      wantedInThread.want(thread.id, { place: hit.place, words: isBefore ? [] : SearchWords.of(words) });
    }
    onChoose(target);
  };
  const answer = useEffectEvent(() => {
    if (takeAwaited() && chosen?._tag === "Said") {
      choose(chosen);
    }
  });
  useEffect(() => {
    if (!isBefore) {
      answer();
    }
  }, [isBefore]);
  return {
    found: all,
    /** In which order they stand, by what is under one heading. */
    kinds,
    targets,
    chosen,
    choose,
    /** Goes to the row before or after, and answers which that is. */
    step: (by: 1 | -1): Target<Entry> | undefined => {
      const next = targets[Math.max(0, Math.min(targets.length - 1, index + by))];
      if (next !== undefined) {
        setHighlighted(next.key);
      }
      return next;
    },
    /** Chooses the one somebody is at. What they mean of what was said may not be there yet. */
    enter: () => {
      if (chosen?._tag === "Said" && isBefore) {
        awaitAnswer();
      } else if (chosen !== undefined) {
        choose(chosen);
      }
    },
    isFetching: isSearching && isFetching,
    /** Whether nothing that was said is known yet. */
    isWaiting: isSearching && error === null && (data === undefined || (isBringing && all.results.length === 0)),
    error,
    /** Whether there is more than was found. */
    isCut: isSearching && data?.isCut === true,
  };
}

/** A thread that is found by its title, as a row of the results. */
export const titled = (thread: Thread): Result => ({
  thread,
  found: { threadId: thread.id, isNamed: true, hits: [], more: 0 },
  hit: undefined,
});
