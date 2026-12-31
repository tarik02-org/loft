import { levelNamed } from "@loft/domain/Level";
import { LevelId } from "@loft/domain/LevelId";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useBringThreads, useLevels, useProjects, useThreads } from "@loft/plugin/client/known";
import { DialogDescription, DialogHeader, DialogTitle } from "@loft/ui/dialog";
import { Modal } from "@loft/ui/dialogs";
import { Labeled } from "@loft/ui/fields";
import { Failed, Problem } from "@loft/ui/notes";
import { LevelIcon } from "@loft/ui/LevelIcon";
import { Select } from "@loft/ui/select";
import type { SelectOption } from "@loft/ui/select";
import { cn } from "@loft/ui/utils";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { ThreadField } from "@loft/plugin/kit/ThreadField";
import { SearchField, SearchLine, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { bringsKeyboard } from "@loft/ui/useIsPhone";
import * as SearchWords from "@loft/utils/SearchWords";

import { useRules, useSaveRule } from "../client/chat.ts";
import type { Names } from "../client/ruleWords.ts";
import {
  aboutName,
  BUNDLED,
  CHOSEN_THREAD,
  everyMinutes,
  FIELD_NAMES,
  fieldsOf,
  mayOptions,
  meansOf,
  NOWHERE,
  saysInWords,
  settledInWords,
  VALUES,
  WRITERS,
} from "../client/ruleWords.ts";
import type { Rules } from "../ChatRpcs.ts";
import type { PersonKind, ShownConnection } from "../contract/Chat.ts";
import { BUNDLE_MINUTES, EVERYWHERE, EVERYWHERE_IN_GROUPS, Says, settle, USUAL, USUAL_BUNDLE } from "../rules.ts";
import type { About, Fields, Rule, Writing } from "../rules.ts";

const isLevel = Schema.is(LevelId);
const withLevel = ([id, name]: readonly [string, string]): SelectOption =>
  isLevel(id) ? [id, name, <LevelIcon key={id} level={id} />] : [id, name];

const decodeSays = Schema.decodeUnknownSync(Says);

const NONE: ReadonlyArray<Rule> = [];
/** Whom the bot listens to is said of groups only, and who writes first and gets reports of one place at a time. */
const elsewhereOf = ({ listensTo: _ofGroups, writesFirst: _ofPlaces, reportsTo: _ofPlacesToo, ...all }: Fields): Says =>
  all;
const ELSEWHERE = elsewhereOf(EVERYWHERE);
const ELSEWHERE_IN_GROUPS = elsewhereOf(EVERYWHERE_IN_GROUPS);
const EVERY: About = { _tag: "Everywhere" };
const ALWAYS_THERE: ReadonlyArray<About> = [
  EVERY,
  { _tag: "Direct" },
  { _tag: "Kind", kind: "owner" },
  { _tag: "Kind", kind: "member" },
  { _tag: "Kind", kind: "guest" },
  { _tag: "Kind", kind: "stranger" },
];
const AS_ELSEWHERE = "";
/** Of "Goes to", for one that is chosen below it. */
const CHOSEN = "thread";
/** Of "Hears", with how often below it. */
const IN_BUNDLES = "bundled";

const keyOf = (about: About): string =>
  about._tag === "Kind"
    ? about.kind
    : about._tag === "Place"
      ? `place ${about.place}`
      : about._tag === "Person"
        ? `person ${about.userId}`
        : about._tag;
/** The server has them by when they were said last, so they would change places with every change. */
const byKey = (one: About, other: About): number => (keyOf(one) < keyOf(other) ? -1 : 1);
/** What a rule says there, with what holds without one. */
const saidOf = (rules: ReadonlyArray<Rule>, about: About, hasGroups: boolean): Says => ({
  ...(about._tag === "Everywhere"
    ? hasGroups
      ? ELSEWHERE_IN_GROUPS
      : ELSEWHERE
    : USUAL.find((rule) => Equal.equals(rule.about, about))?.says),
  ...rules.find((rule) => Equal.equals(rule.about, about))?.says,
});

interface ChatRulesProps {
  readonly connection: ShownConnection;
  readonly onClose: () => void;
}

/** What happens to messages of a workspace: by where they are written, and by whom. */
export function ChatRules({ connection: { id, name, hasGroups, zoneId }, onClose }: ChatRulesProps) {
  const { data, error } = useRules(id);
  const [at, setAt] = useState(keyOf({ _tag: "Everywhere" }));
  const projects = useProjects();
  const threads = useThreads();
  const levels = useLevels();
  const names: Names = {
    levels,
    project: (project) => projects.find((one) => one.id === project)?.name ?? "Deleted project",
    thread: (thread) => threads.find((one) => one.id === thread)?.title ?? "gone",
  };
  // Those of the chats come later, and hold nothing up.
  useBringThreads((data?.threads ?? []).map(({ threadId }) => threadId));
  const isAsked = useBringThreads(
    (data?.rules ?? []).flatMap(({ says: { goesTo, writesFirst } }) =>
      [goesTo, writesFirst].map((one) =>
        typeof one === "object" && one?._tag === "Thread" ? one.threadId : undefined,
      ),
    ),
  );
  // Until then nobody knows which threads are gone.
  const { rules, known } = data === undefined || isAsked ? { rules: NONE, known: [] } : data;
  const nameOf = (about: About) => known.find((one) => Equal.equals(one.about, about))?.name;
  const ruled = rules.map((rule) => rule.about);
  // Those with a rule of their own are looked for more often than those who only wrote once. One that gets its first rule
  // now stays where it is.
  const [first, setFirst] = useState<ReadonlySet<string>>();
  if (first === undefined && data !== undefined && !isAsked) {
    setFirst(new Set(ruled.map(keyOf)));
  }
  const abouts = [
    ...ALWAYS_THERE,
    ...ruled.filter((about) => first?.has(keyOf(about)) === true).toSorted(byKey),
    ...known.map((one) => one.about),
    ...ruled,
  ].filter((about, index, all) => all.findIndex((one) => Equal.equals(one, about)) === index);
  const chosen = abouts.find((about) => keyOf(about) === at) ?? EVERY;
  return (
    <Modal className="sm:max-w-3xl" onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Rules for {name}</DialogTitle>
        <DialogDescription>
          Rules for a person come first, then rules for the chat, then the general ones. For permissions, the stricter
          of person and chat applies. Where a chat has one thread, everyone’s messages go there.
        </DialogDescription>
      </DialogHeader>
      {/* It is as high as the most that is said of anything, so nothing moves as one goes from one to another. */}
      <div className="grid min-h-0 flex-1 gap-4 px-6 pt-1 pb-6 max-sm:overflow-y-auto sm:grid-cols-[14rem_minmax(0,1fr)] sm:grid-rows-[minmax(0,1fr)_auto]">
        <Abouts
          abouts={abouts}
          chosen={chosen}
          nameOf={(about) => aboutName(about, nameOf)}
          saysOf={(about) => saysInWords(saidOf(rules, about, hasGroups), names)}
          onChoose={(about) => {
            setAt(keyOf(about));
          }}
        />
        <div className="-m-1 grid content-start p-1 sm:min-h-0 sm:overflow-y-auto">
          <MostFields hasGroups={hasGroups} />
          <div className="col-start-1 row-start-1 grid min-w-0 content-start gap-3">
            {data !== undefined && (
              <OneRule
                key={keyOf(chosen)}
                connectionId={id}
                hasGroups={hasGroups}
                zoneId={zoneId}
                about={chosen}
                rules={rules}
                names={names}
                used={data.threads}
              />
            )}
            <Failed error={error} />
          </div>
        </div>
        {data !== undefined && (
          <Outcome abouts={abouts} known={known} rules={rules} nameOf={nameOf} names={names} hasGroups={hasGroups} />
        )}
      </div>
    </Modal>
  );
}

interface AboutsProps {
  readonly abouts: ReadonlyArray<About>;
  readonly chosen: About;
  readonly nameOf: (about: About) => string;
  readonly saysOf: (about: About) => string;
  readonly onChoose: (about: About) => void;
}

/** Whom and what rules are about, to choose one, with a search by their names. */
function Abouts({ abouts, chosen, nameOf, saysOf, onChoose }: AboutsProps) {
  const [query, setQuery] = useState("");
  const words = SearchWords.of(query);
  const found = abouts.filter((about) => SearchWords.areIn(nameOf(about), words));
  return (
    // It is as high as what is beside it, however many there are.
    <div className="flex h-60 flex-col gap-1 sm:row-span-2 sm:h-0 sm:min-h-full">
      <SearchList items={found.map(keyOf)} words={query} onWords={setQuery} highlightsFirst={query.trim() !== ""}>
        <SearchField
          autoFocus={!bringsKeyboard()}
          aria-label={FIND}
          placeholder={FIND}
          className="h-8 w-full shrink-0 rounded-md border border-input bg-transparent px-2 text-sm outline-none placeholder:text-placeholder focus-visible:ring-2 focus-visible:ring-ring max-sm:h-10 max-sm:text-base"
        />
        <SearchRows aria-label="Rules" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
          {found.map((about) => (
            <SearchRow
              key={keyOf(about)}
              value={keyOf(about)}
              aria-selected={about === chosen}
              className={cn(
                "grid h-12 w-full cursor-pointer content-center rounded-md px-2 text-left text-sm outline-none data-highlighted:bg-accent/60",
                about === chosen && "bg-accent data-highlighted:bg-accent",
              )}
              onClick={() => {
                onChoose(about);
              }}
            >
              <span className="truncate font-medium">{nameOf(about)}</span>
              <span className="truncate text-xs text-muted-foreground">{saysOf(about)}</span>
            </SearchRow>
          ))}
          {found.length === 0 && <SearchLine>No results</SearchLine>}
        </SearchRows>
      </SearchList>
    </div>
  );
}
const FIND = "Find a chat or a person";

/** Fields that can have another one below them. */
const WITH_MORE: ReadonlySet<keyof Fields> = new Set(["hears", "goesTo", "writesFirst"]);

/** Takes the room of all that can be said of a place, which is more than of anything else. Nobody sees or hears it. */
const MostFields = ({ hasGroups }: Pick<ShownConnection, "hasGroups">) => (
  <div aria-hidden className="invisible col-start-1 row-start-1 grid content-start gap-3">
    {fieldsOf({ _tag: "Place", place: "" }, hasGroups).map((field) => (
      <Labeled key={field} label={FIELD_NAMES[field]}>
        <span className="h-8.5 sm:h-7.5" />
        {WITH_MORE.has(field) && <span className="h-8.5 sm:h-7.5" />}
      </Labeled>
    ))}
  </div>
);

const hintOf = (hint: string | undefined) => (hint === undefined ? {} : { hint });

/** Also one that is none of these, as an agent or a script may have said it. */
const minuteOptions = (chosen: number) =>
  [...new Set([...BUNDLE_MINUTES, chosen])]
    .toSorted((one, other) => one - other)
    .map((minutes): readonly [string, string] => [`${minutes}`, everyMinutes(minutes)]);

/** Also one that is gone, or nobody would see why nothing comes there. */
const projectOptions = (projects: ReadonlyArray<Project>, chosen: Project["id"]) => [
  ...(projects.some(({ id }) => id === chosen) ? [] : [[chosen, "Deleted project"] as const]),
  ...projects.map(({ id, name }) => [id, name] as const),
];

interface OneRuleProps extends Pick<ShownConnection, "hasGroups" | "zoneId"> {
  readonly connectionId: ShownConnection["id"];
  readonly about: About;
  readonly rules: ReadonlyArray<Rule>;
  readonly names: Names;
  /** The threads that are written to from there, by the channel. */
  readonly used: Rules["threads"];
}

function OneRule({ connectionId, hasGroups, zoneId, about, rules: stored, names, used }: OneRuleProps) {
  const save = useSaveRule(connectionId);
  // What is on its way counts already, or the next choice would undo it.
  const rules = save.isPending ? [save.variables, ...stored] : stored;
  const projects = useProjects();
  const own = rules.find((rule) => Equal.equals(rule.about, about))?.says ?? {};
  const said = saidOf(rules, about, hasGroups);
  const isEverywhere = about._tag === "Everywhere";
  // Those of subagents and of automations have others who write to them.
  const threads = useThreads().filter(({ parent }) => parent === null);
  const isPlace = about._tag === "Place";
  const ofChat = used.filter(({ place }) => !isPlace || place === about.place).map(({ threadId }) => threadId);
  const first =
    ofChat.length === 0 ? undefined : { heading: isPlace ? "In this chat" : "In these chats", ids: new Set(ofChat) };
  /** What is chosen before somebody says which one. */
  const usualOf = (all: ReadonlyArray<Thread>) => all.find(({ id }) => first?.ids.has(id) === true) ?? all[0];
  // Nothing goes from one zone into another.
  const projectsHere = projects.filter((one) => one.zoneId === zoneId);
  const threadsHere = threads.filter((one) => projectsHere.some(({ id }) => id === one.projectId));
  const writersNamed = (value: string): Fields["writesFirst"] | undefined => {
    const [project] = projectsHere;
    const thread = usualOf(threadsHere);
    return value === "Project" && project !== undefined
      ? { _tag: "Project", projectId: project.id }
      : value === "Thread" && thread !== undefined
        ? { _tag: "Thread", threadId: thread.id }
        : undefined;
  };
  const change = (field: keyof Fields, value: string) => {
    const usual = usualOf(threads);
    const goesTo = value === CHOSEN && usual !== undefined ? { _tag: "Thread", threadId: usual.id } : value;
    const hears = value === IN_BUNDLES ? { _tag: "Bundled", minutes: USUAL_BUNDLE } : value;
    const says = decodeSays({
      ...Object.fromEntries(Object.entries(own).filter(([one]) => one !== field)),
      ...(value === AS_ELSEWHERE
        ? {}
        : {
            [field]:
              field === "project" && value === "own"
                ? null
                : field === "goesTo"
                  ? goesTo
                  : field === "hears"
                    ? hears
                    : field === "writesFirst"
                      ? writersNamed(value)
                      : value,
          }),
    });
    save.mutate({ about, says }, { failed: SHOWN_HERE });
  };
  /** Whom it listens to in a group is said there or nowhere, and cannot be taken back. */
  const unsaidOf = (field: keyof Fields): ReadonlyArray<readonly [string, string]> =>
    field === "listensTo"
      ? said.listensTo === undefined
        ? [[AS_ELSEWHERE, "Not set yet"]]
        : []
      : isEverywhere || field === "writesFirst" || field === "reportsTo"
        ? []
        : [[AS_ELSEWHERE, "Default"]];
  const optionsOf = (field: keyof Fields): ReadonlyArray<SelectOption> =>
    field === "writesFirst"
      ? Object.entries(WRITERS).filter(
          ([who]) => who === AS_ELSEWHERE || who === said.writesFirst?._tag || writersNamed(who) !== undefined,
        )
      : field === "reportsTo"
        ? [
            [AS_ELSEWHERE, NOWHERE],
            ...(typeof said.reportsTo === "string"
              ? projectOptions(projectsHere, said.reportsTo)
              : projectsHere.map((one) => [one.id, one.name] as const)),
          ]
        : field === "project"
          ? [["own", "Same as the workspace"], ...projects.map((one) => [one.id, one.name] as const)]
          : [
              ...(field === "may" ? mayOptions(names).map(withLevel) : Object.entries(VALUES[field])),
              ...(field === "hears" && about._tag !== "Direct" ? [[IN_BUNDLES, BUNDLED] as const] : []),
              ...(field === "goesTo" && threads.length > 0 ? [[CHOSEN, CHOSEN_THREAD] as const] : []),
            ];
  const valueOf = (field: keyof Fields): string => {
    const value = said[field];
    return value === undefined
      ? AS_ELSEWHERE
      : value === null
        ? "own"
        : field === "may" && said.may !== undefined && said.may !== "nothing" && said.may !== "asOwner"
          ? levelNamed(names.levels, said.may).id
          : typeof value === "object"
            ? value._tag === "Bundled"
              ? IN_BUNDLES
              : value._tag === "Thread" && field === "goesTo"
                ? CHOSEN
                : value._tag
            : value;
  };
  return (
    <>
      {fieldsOf(about, hasGroups).map((field) => (
        <Labeled key={field} label={FIELD_NAMES[field]} {...hintOf(meansOf(field, said, about))}>
          <Select
            aria-label={FIELD_NAMES[field]}
            options={[...unsaidOf(field), ...optionsOf(field)]}
            value={valueOf(field)}
            onChange={(value) => {
              change(field, value);
            }}
          />
          {field === "hears" && typeof said.hears === "object" && (
            <Select
              aria-label="How often"
              options={minuteOptions(said.hears.minutes)}
              value={`${said.hears.minutes}`}
              onChange={(minutes) => {
                save.mutate(
                  { about, says: { ...own, hears: { _tag: "Bundled", minutes: Number(minutes) } } },
                  { failed: SHOWN_HERE },
                );
              }}
            />
          )}
          {field === "goesTo" && typeof said.goesTo === "object" && (
            <ThreadField
              label="Thread"
              value={said.goesTo.threadId}
              threads={threads}
              first={first}
              onChange={(threadId) => {
                save.mutate({ about, says: { ...own, goesTo: { _tag: "Thread", threadId } } }, { failed: SHOWN_HERE });
              }}
            />
          )}
          {field === "writesFirst" && said.writesFirst?._tag === "Project" && (
            <Select
              aria-label="Whose agents can write first"
              options={projectOptions(projectsHere, said.writesFirst.projectId)}
              value={said.writesFirst.projectId}
              onChange={(projectId) => {
                save.mutate(
                  { about, says: { ...own, writesFirst: { _tag: "Project", projectId } } },
                  { failed: SHOWN_HERE },
                );
              }}
            />
          )}
          {field === "writesFirst" && said.writesFirst?._tag === "Thread" && (
            <ThreadField
              label="Which thread can write first"
              value={said.writesFirst.threadId}
              threads={threadsHere}
              first={first}
              onChange={(threadId) => {
                save.mutate(
                  { about, says: { ...own, writesFirst: { _tag: "Thread", threadId } } },
                  { failed: SHOWN_HERE },
                );
              }}
            />
          )}
        </Labeled>
      ))}
      {said.project !== undefined && said.project !== null && projects.every((one) => one.id !== said.project) && (
        <p className="text-xs text-warning">{names.project(said.project)}</p>
      )}
      <Problem error={save.error} />
    </>
  );
}

interface OutcomeProps extends Pick<OneRuleProps, "rules" | "names" | "hasGroups">, Pick<Rules, "known"> {
  readonly abouts: ReadonlyArray<About>;
  readonly nameOf: (about: About) => string | undefined;
}

/** What holds in the end for somebody somewhere, and which rule says so. */
function Outcome({ abouts, known, rules, nameOf, names, hasGroups }: OutcomeProps) {
  const people = abouts.filter(({ _tag }) => _tag === "Kind" || _tag === "Person");
  const places = abouts.filter(({ _tag }) => _tag === "Direct" || _tag === "Place");
  const [who, setWho] = useState("member");
  const [where, setWhere] = useState("Direct");
  const person = people.find((about) => keyOf(about) === who);
  const place = places.find((about) => keyOf(about) === where);
  const kind = known.find((one) => person !== undefined && Equal.equals(one.about, person))?.kind ?? "member";
  const writing = writingOf(person, kind, place, hasGroups);
  const own = settle(rules, { ...writing, person: { ...writing.person, isOwner: true } });
  // Only the owner is asked for leave, also for what others want: so that is by the rules for them.
  const settled = writing.person.isOwner ? own : { ...settle(rules, writing), approvals: own.approvals };
  const fields: ReadonlyArray<keyof Fields> = ["may", "hears", "goesTo", "project", "approvals", "always"];
  const options = (all: ReadonlyArray<About>) => all.map((about) => [keyOf(about), aboutName(about, nameOf)] as const);
  return (
    <section className="grid gap-2 border-t border-border/60 pt-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span>A message from</span>
        <Select aria-label="Who writes" options={options(people)} value={who} onChange={setWho} />
        <span>in</span>
        <Select aria-label="Where" options={options(places)} value={where} onChange={setWhere} />
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {fields.map((field) => (
          // It is said to the person alone, and its line stays free for everybody else.
          <div
            key={field}
            aria-hidden={field === "always" && !writing.person.isOwner}
            className={cn("contents", field === "always" && !writing.person.isOwner && "*:invisible")}
          >
            <dt className="text-muted-foreground">{FIELD_NAMES[field]}</dt>
            <dd className="min-w-0 truncate">
              {settledInWords(settled, field, names)}{" "}
              <span className="text-xs text-muted-foreground">{aboutName(settled[field].from, nameOf)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const writingOf = (
  person: About | undefined,
  kind: PersonKind,
  place: About | undefined,
  hasGroups: boolean,
): Writing => ({
  person: {
    userId: person?._tag === "Person" ? person.userId : "",
    kind: person?._tag === "Kind" && person.kind !== "owner" ? person.kind : kind,
    isOwner: person?._tag === "Kind" && person.kind === "owner",
  },
  place: {
    id: place?._tag === "Place" ? place.place : "",
    isDirect: place?._tag !== "Place",
    isGroup: place?._tag === "Place" && hasGroups,
  },
});
