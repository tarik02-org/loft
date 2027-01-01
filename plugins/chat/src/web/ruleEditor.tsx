import { levelNamed } from "@loft/domain/Level";
import { LevelId } from "@loft/domain/LevelId";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useProjects, useThreads } from "@loft/plugin/client/known";
import { ThreadField } from "@loft/plugin/kit/ThreadField";
import { Choice } from "@loft/ui/Choice";
import { FieldGroup } from "@loft/ui/fields";
import { LevelIcon } from "@loft/ui/LevelIcon";
import { Problem } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import type { SelectOption } from "@loft/ui/select";
import { cn } from "@loft/ui/utils";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { HashIcon, MessageCircleIcon, UsersIcon, SlidersHorizontalIcon, UserRoundIcon } from "lucide-react";
import { useState } from "react";

import { useSaveRule } from "../client/chat.ts";
import type { Names } from "../client/ruleWords.ts";
import {
  aboutName,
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
import {
  keyOf,
  BUNDLE_MINUTES,
  EVERYWHERE,
  EVERYWHERE_IN_GROUPS,
  Says,
  settle,
  USUAL,
  USUAL_BUNDLE,
} from "../rules.ts";
import type { About, Fields, Rule, Writing } from "../rules.ts";

const isLevel = Schema.is(LevelId);
const withLevel = ([id, name]: readonly [string, string]): SelectOption =>
  isLevel(id) ? [id, name, <LevelIcon key={id} level={id} />] : [id, name];

const decodeSays = Schema.decodeUnknownSync(Says);

/** Whom the bot listens to is said of groups only, and who writes first and gets reports of one place at a time. */
const elsewhereOf = ({ listensTo: _ofGroups, writesFirst: _ofPlaces, reportsTo: _ofPlacesToo, ...all }: Fields): Says =>
  all;
const ELSEWHERE = elsewhereOf(EVERYWHERE);
const ELSEWHERE_IN_GROUPS = elsewhereOf(EVERYWHERE_IN_GROUPS);

export const EVERY: About = { _tag: "Everywhere" };
export const ALWAYS_THERE: ReadonlyArray<About> = [
  EVERY,
  { _tag: "Direct" },
  { _tag: "Kind", kind: "owner" },
  { _tag: "Kind", kind: "member" },
  { _tag: "Kind", kind: "guest" },
  { _tag: "Kind", kind: "stranger" },
];

const AS_ELSEWHERE = "";
const DEFAULT_READS = "default";
/** Of "Goes to", for one that is chosen below it. */
const CHOSEN = "thread";
/** Of "Hears", with how often below it. */
const IN_BUNDLES = "bundled";

/** What a rule says there, with what holds without one. */
export const saidOf = (rules: ReadonlyArray<Rule>, about: About, hasGroups: boolean): Says => ({
  ...(about._tag === "Everywhere"
    ? hasGroups
      ? ELSEWHERE_IN_GROUPS
      : ELSEWHERE
    : USUAL.find((rule) => Equal.equals(rule.about, about))?.says),
  ...rules.find((rule) => Equal.equals(rule.about, about))?.says,
});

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
  readonly title: string;
}

const READS = [
  { id: "mentions", name: VALUES.hears.mentions },
  { id: IN_BUNDLES, name: "Batched" },
  { id: "everything", name: "Everything" },
  { id: "nothing", name: VALUES.hears.nothing },
];

export function RuleCard({ connectionId, hasGroups, zoneId, title, about, rules: stored, names, used }: OneRuleProps) {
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
  const unsaidOf = (field: keyof Fields): ReadonlyArray<SelectOption> =>
    isEverywhere || field === "writesFirst" || field === "reportsTo" ? [] : [[AS_ELSEWHERE, "Default"]];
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
              ...(field === "goesTo" && threads.length > 0 ? [[CHOSEN, CHOSEN_THREAD] as const] : []),
            ];
  const valueOf = (field: keyof Fields): string => {
    const value = isEverywhere ? said[field] : own[field];
    return value === undefined
      ? AS_ELSEWHERE
      : value === null
        ? field === "project"
          ? "own"
          : AS_ELSEWHERE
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

  const Icon = isEverywhere
    ? SlidersHorizontalIcon
    : about._tag === "Direct"
      ? MessageCircleIcon
      : isPlace
        ? hasGroups
          ? UsersIcon
          : HashIcon
        : about._tag === "Kind"
          ? UsersIcon
          : UserRoundIcon;
  const summary = saysInWords(said, names);
  const reads = READS.filter(({ id }) => id !== IN_BUNDLES || about._tag !== "Direct");
  return (
    <section
      aria-label={title}
      className="@container grid grid-cols-1 gap-3 rounded-xl border border-border/60 bg-card p-3 shadow-xs/5 sm:p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border/60 pb-2.5">
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{title}</span>
          </h3>
          <p className="mt-1 text-xs wrap-anywhere text-muted-foreground">{summary || "Uses default rules"}</p>
        </div>
        {hasGroups && isPlace && (
          <Choice
            label={FIELD_NAMES.listensTo}
            options={Object.entries(VALUES.listensTo).map(([id, name]) => ({ id, name }))}
            value={said.listensTo ?? AS_ELSEWHERE}
            onChange={(value) => {
              change("listensTo", value);
            }}
          />
        )}
      </div>
      {hasGroups && isPlace && (
        <p className="text-xs text-muted-foreground empty:hidden">{meansOf("listensTo", said, about)}</p>
      )}
      <div className="grid grid-cols-1 items-start gap-x-4 gap-y-3 @md:grid-cols-2 @2xl:grid-cols-3">
        {fieldsOf(about, hasGroups)
          .filter((field) => field !== "listensTo")
          .map((field) =>
            field === "hears" ? (
              <div key={field} className="min-w-0 @md:col-span-2">
                <FieldGroup label={FIELD_NAMES.hears} hint={meansOf(field, said, about)}>
                  <Choice
                    label={FIELD_NAMES.hears}
                    options={isEverywhere ? reads : [{ id: DEFAULT_READS, name: "Default" }, ...reads]}
                    className="max-w-full flex-wrap"
                    value={valueOf(field) || DEFAULT_READS}
                    onChange={(value) => {
                      change(field, value === DEFAULT_READS ? AS_ELSEWHERE : value);
                    }}
                  />
                  {typeof said.hears === "object" && (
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
                </FieldGroup>
              </div>
            ) : (
              <FieldGroup key={field} label={FIELD_NAMES[field]} hint={meansOf(field, said, about)}>
                <Select
                  aria-label={FIELD_NAMES[field]}
                  options={[...unsaidOf(field), ...optionsOf(field)]}
                  value={valueOf(field)}
                  onChange={(value) => {
                    change(field, value);
                  }}
                />
                {field === "goesTo" && typeof said.goesTo === "object" && (
                  <ThreadField
                    label="Thread"
                    value={said.goesTo.threadId}
                    threads={threads}
                    first={first}
                    onChange={(threadId) => {
                      save.mutate(
                        { about, says: { ...own, goesTo: { _tag: "Thread", threadId } } },
                        { failed: SHOWN_HERE },
                      );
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
              </FieldGroup>
            ),
          )}
      </div>
      {said.project !== undefined && said.project !== null && projects.every((one) => one.id !== said.project) && (
        <p className="text-xs text-warning">{names.project(said.project)}</p>
      )}
      <Problem error={save.error} />
    </section>
  );
}

interface OutcomeProps extends Pick<OneRuleProps, "rules" | "names" | "hasGroups">, Pick<Rules, "known"> {
  readonly selected: About;
  readonly abouts: ReadonlyArray<About>;
  readonly nameOf: (about: About) => string | undefined;
  readonly owner: ShownConnection["owner"];
}

/** What holds in the end for somebody somewhere, and which rule says so. */
export function Outcome({ selected, abouts, known, rules, nameOf, names, hasGroups, owner }: OutcomeProps) {
  const people = abouts.filter(({ _tag }) => _tag === "Kind" || _tag === "Person");
  const places = abouts.filter(({ _tag }) => _tag === "Direct" || _tag === "Place");
  const [who, setWho] = useState("member");
  const [where, setWhere] = useState("Direct");
  const person =
    selected._tag === "Person" || selected._tag === "Kind"
      ? selected
      : (people.find((about) => keyOf(about) === who) ?? people[0]);
  const place =
    selected._tag === "Place" || selected._tag === "Direct"
      ? selected
      : (places.find((about) => keyOf(about) === where) ?? places[0]);
  const kind =
    person?._tag === "Person" && person.userId !== owner?.userId
      ? known.find((one) => Equal.equals(one.about, person))?.kind
      : "member";
  const options = (all: ReadonlyArray<About>) => all.map((about) => [keyOf(about), aboutName(about, nameOf)] as const);
  return (
    <section className="grid grid-cols-1 gap-2.5 border-t border-border/60 pt-3 text-sm">
      <h3 className="font-medium">Effective result</h3>
      <div className="flex flex-wrap items-center gap-2 wrap-anywhere">
        <span className="text-muted-foreground">A message from</span>
        {selected._tag === "Kind" || selected._tag === "Person" ? (
          aboutName(selected, nameOf)
        ) : (
          <Select
            aria-label="Who writes"
            options={options(people)}
            value={person ? keyOf(person) : who}
            onChange={setWho}
          />
        )}
        <span className="text-muted-foreground">in</span>
        {selected._tag === "Direct" || selected._tag === "Place" ? (
          aboutName(selected, nameOf)
        ) : (
          <Select
            aria-label="Where"
            options={options(places)}
            value={place ? keyOf(place) : where}
            onChange={setWhere}
          />
        )}
      </div>
      {kind === null || kind === undefined ? (
        <p>Loft doesn’t know which group of people this person belongs to.</p>
      ) : (
        <Result
          writing={writingOf(person, kind, place, hasGroups, owner)}
          {...{ owner, rules, names, nameOf, place }}
        />
      )}
    </section>
  );
}

function Result({
  writing,
  owner,
  rules,
  names,
  nameOf,
  place,
}: Pick<OutcomeProps, "owner" | "rules" | "names" | "nameOf"> & {
  readonly writing: Writing;
  readonly place: About | undefined;
}) {
  const own = settle(rules, {
    place: writing.place,
    person: { userId: owner?.userId ?? "", kind: "member", isOwner: true },
  });
  // Only the owner is asked for leave, also for what others want: so that is by the rules for them.
  const settled = writing.person.isOwner ? own : { ...settle(rules, writing), approvals: own.approvals };
  const fields: ReadonlyArray<keyof Fields> = ["may", "hears", "goesTo", "project", "approvals", "always"];
  return (
    <>
      {!writing.person.isOwner && (
        <p className="text-xs text-muted-foreground">
          Where both set a level, the stricter rule applies to each action.
        </p>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {fields.map((field) => (
          // It is said to the person alone, and its line stays free for everybody else.
          <div
            key={field}
            aria-hidden={field === "always" && !writing.person.isOwner}
            className={cn("contents", field === "always" && !writing.person.isOwner && "*:invisible")}
          >
            <dt className="text-muted-foreground">{FIELD_NAMES[field]}</dt>
            <dd className="min-w-0 wrap-anywhere">
              {settledInWords(settled, field, names)}{" "}
              <span className="text-xs text-muted-foreground">
                {aboutName(settled[field].from, nameOf)}
                {field === "may" &&
                  settled.may.and !== undefined &&
                  place !== undefined &&
                  ` · ${aboutName(place, nameOf)}`}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export const writingOf = (
  person: About | undefined,
  kind: PersonKind,
  place: About | undefined,
  hasGroups: boolean,
  owner: ShownConnection["owner"],
): Writing => ({
  person: {
    userId:
      person?._tag === "Person"
        ? person.userId
        : person?._tag === "Kind" && person.kind === "owner"
          ? (owner?.userId ?? "")
          : "",
    kind: person?._tag === "Kind" && person.kind !== "owner" ? person.kind : kind,
    isOwner:
      person?._tag === "Person" ? person.userId === owner?.userId : person?._tag === "Kind" && person.kind === "owner",
  },
  place: {
    id: place?._tag === "Place" ? place.place : "",
    isDirect: place?._tag !== "Place",
    isGroup: place?._tag === "Place" && hasGroups,
  },
});
