import { equipmentAt, LEVEL_HINTS, LEVELS, levelsOf } from "@loft/client/equipment/equipment";
import { useSkills } from "@loft/client/queries/lists";
import { useCheckSkill, useRemoveSkill } from "@loft/client/queries/skills";
import { useEquipmentLists } from "@loft/client/queries/together";
import { refOf, SKILL } from "@loft/domain/Equipment";
import type { Level } from "@loft/domain/Equipment";
import type { Skill, SkillName } from "@loft/domain/Skill";
import { ALL_ZONES } from "@loft/domain/Zones";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { among, fits, groupsOf } from "@loft/plugin/client/facets";
import type { Facet } from "@loft/plugin/client/facets";
import { useView } from "@loft/plugin/client/view";
import { useFormDrafts } from "@loft/plugin/kit/FormDraft";
import { ListSearch } from "@loft/plugin/kit/ListSearch";
import { AddButton } from "@loft/ui/AddButton";
import { Badge } from "@loft/ui/badge";
import { Button } from "@loft/ui/button";
import { ContextMenu, MenuButton } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { copyText } from "@loft/ui/copying";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { ListRow } from "@loft/ui/ListRow";
import { Empty, Note, Problem } from "@loft/ui/notes";
import { ShownThing } from "@loft/ui/ShownThing";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import * as Plural from "@loft/utils/Plural";
import * as SearchWords from "@loft/utils/SearchWords";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  CopyIcon,
  EllipsisIcon,
  EyeIcon,
  GaugeIcon,
  ListChecksIcon,
  MapPinIcon,
  RefreshCwIcon,
  SquarePenIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useContext, useState } from "react";

import { toSettings, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { useFoldedGroups } from "#/components/settings/foldedGroups.ts";
import { AddSkillsDialog } from "#/components/skills/AddSkillsDialog.tsx";
import { Availability } from "#/components/skills/Availability.tsx";
import { removalWarning } from "#/components/skills/removal.ts";
import { skillGroups } from "#/components/skills/skillGroups.ts";
import type { SkillsTogether } from "#/components/skills/skillGroups.ts";
import { useElsewhere } from "#/components/skills/SkillView.tsx";
import { SourceDialog } from "#/components/skills/SourceDialog.tsx";
import { SourceMark } from "#/components/skills/SourceMark.tsx";

type Asked =
  | { readonly kind: "add"; readonly draftId: string }
  | { readonly kind: "choose"; readonly group: SkillsTogether }
  | { readonly kind: "move"; readonly skill: Skill }
  | { readonly kind: "remove"; readonly skills: ReadonlyArray<Skill>; readonly group?: SkillsTogether };

const CHOSEN = Schema.Array(Schema.String);
const LEVEL_VALUES = (["on", "demand", "off"] as const).map((level) => ({ id: level, name: LEVELS[level] }));

const levelsIn = (lists: ReturnType<typeof useEquipmentLists>, { name, zones = ALL_ZONES }: Skill) =>
  levelsOf(lists, equipmentAt(lists.equipment, "skills", name) ?? { ref: refOf(SKILL, name), usual: null, zones });

/** All skills under what they are from, each with what it is for. */
export function SkillList() {
  const skills = useSkills();
  const navigate = useNavigate();
  const drafts = useFormDrafts("skill", ({ name = "", description }) => ({ title: name, detail: description }));
  const folded = useFoldedGroups();
  const [typed, setTyped] = useView("skills/words", Schema.String, "");
  const [chosen, setChosen] = useView("skills/chosen", CHOSEN, []);
  const lists = useEquipmentLists();
  const [asked, setAsked] = useState<Asked>();
  const shown = useContext(ShownThing);
  const check = useCheckSkill();

  const words = SearchWords.of(typed);
  const isSearched = words.length + chosen.length > 0;
  const together = skillGroups(skills);
  const facets: ReadonlyArray<Facet<Skill>> = [
    {
      id: "level",
      name: "For agents",
      all: LEVEL_VALUES,
      of: (skill) => among(LEVEL_VALUES)(levelsIn(lists, skill).usual),
    },
    {
      id: "from",
      name: "From",
      all: together.map(({ key, name }) => ({ id: key, name })),
      of: ({ name }) =>
        together
          .filter((group) => group.skills.some((one) => one.name === name))
          .map((group) => ({ id: group.key, name: group.name })),
    },
  ];
  const groups = together.flatMap((group) => {
    const found = group.skills.filter(
      (skill) =>
        skill.name === shown.id ||
        (SearchWords.areIn(`${skill.name} ${skill.current.description} ${group.name}`, words) &&
          fits(facets, skill, chosen)),
    );
    return found.length === 0 ? [] : [{ group, found }];
  });
  const begun =
    chosen.length > 0 ? [] : drafts.filter(({ title, detail = "" }) => SearchWords.areIn(`${title} ${detail}`, words));
  const add = (
    <AddButton
      to="Skills"
      adds={() => {
        setAsked({ kind: "add", draftId: crypto.randomUUID() });
      }}
    />
  );
  const close = () => {
    setAsked(undefined);
  };
  return (
    <>
      {skills.length + drafts.length === 0 ? (
        <section aria-label="Skills" className="grid justify-items-center">
          <Empty>No skills yet. They are instructions for certain tasks, which agents read when they need them.</Empty>
          {add}
        </section>
      ) : (
        <section aria-label="Skills" className="flex flex-1 flex-col text-sm">
          <ListSearch
            what="skills"
            words={typed}
            onWords={setTyped}
            groups={groupsOf(facets, skills, chosen)}
            chosen={chosen}
            onChoose={setChosen}
            end={<div className="ms-auto flex items-center gap-2 sm:h-7.5">{add}</div>}
          />
          <Problem error={check.error} />
          {groups.length + begun.length === 0 && (
            <p className="px-2 py-2 text-muted-foreground max-md:text-base">No results</p>
          )}
          {begun.map(({ id, title, detail, onRemove }) => (
            <ListRow
              key={id}
              id={null}
              mark={<SquarePenIcon aria-hidden className="size-4" />}
              title={title === "" ? "Without a name" : title}
              end="Draft"
              note={detail === undefined || detail === "" ? undefined : detail}
              onOpen={() => {
                setAsked({ kind: "add", draftId: id });
              }}
              controls={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={`Remove the draft: ${title === "" ? "Without a name" : title}`}
                  onClick={onRemove}
                >
                  <XIcon />
                </Button>
              }
            />
          ))}
          {groups.map(({ group, found }) => {
            const isOpen = isSearched || !folded.has(group.key) || found.some(({ name }) => name === shown.id);
            return (
              <section key={group.key} aria-label={group.name} className="pt-3">
                <Head
                  group={group}
                  isOpen={isOpen}
                  isChecking={check.isPending}
                  onToggle={() => {
                    folded.toggle(group.key);
                  }}
                  onAsk={setAsked}
                  onCheck={(name) => {
                    check.mutate(name, { failed: SHOWN_HERE });
                  }}
                />
                {isOpen &&
                  found.map((skill) => (
                    <SkillRow
                      key={skill.name}
                      skill={skill}
                      onAsk={setAsked}
                      onOpen={() => {
                        void navigate({
                          to: "/skills/$skill",
                          params: { skill: skill.name },
                          search: toSettings(undefined),
                        });
                      }}
                    />
                  ))}
              </section>
            );
          })}
        </section>
      )}
      <DialogPresence>
        {asked === undefined ? undefined : asked.kind === "add" ? (
          <AddSkillsDialog draftId={asked.draftId} onClose={close} />
        ) : asked.kind === "choose" ? (
          <SourceDialog name={asked.group.name} skills={asked.group.skills} onClose={close} />
        ) : asked.kind === "move" ? (
          <Availability skill={asked.skill} onClose={close} />
        ) : (
          <RemoveDialog skills={asked.skills} group={asked.group} onClose={close} />
        )}
      </DialogPresence>
    </>
  );
}

interface RemoveDialogProps {
  readonly skills: ReadonlyArray<Skill>;
  /** Given where all of it goes. */
  readonly group: SkillsTogether | undefined;
  readonly onClose: () => void;
}

function RemoveDialog({ skills, group, onClose }: RemoveDialogProps) {
  const lists = useEquipmentLists();
  const remove = useRemoveSkill();
  const [first, ...others] = skills.map(({ name }) => name);
  return first === undefined ? null : (
    <ConfirmDialog
      title={`Remove ${group === undefined ? first : `${Plural.count(skills.length, "skill")} from ${group.name}`}?`}
      description={removalWarning(lists, [first, ...others], group?.source)}
      action="Remove"
      onConfirm={() => remove.run([first, ...others])}
      onClose={onClose}
    />
  );
}

interface HeadProps {
  readonly group: SkillsTogether;
  readonly isOpen: boolean;
  readonly isChecking: boolean;
  readonly onToggle: () => void;
  readonly onAsk: (asked: Asked) => void;
  /** Any of a source stands for all of it. */
  readonly onCheck: (name: SkillName) => void;
}

/** Over those that are from one place, with what is done to all of them. */
function Head({ group, isOpen, isChecking, onToggle, onAsk, onCheck }: HeadProps) {
  const { name, source, skills } = group;
  const lists = useEquipmentLists();
  const openSettings = useOpenSettings();
  const newer = skills.filter((skill) => skill.newer !== null).length;
  const [first] = skills;
  const entries = (): ReadonlyArray<MenuEntry> =>
    source === undefined || first === undefined
      ? []
      : [
          {
            label: "Choose skills…",
            icon: ListChecksIcon,
            onSelect: () => {
              onAsk({ kind: "choose", group });
            },
          },
          {
            label: "Check for newer versions",
            icon: RefreshCwIcon,
            disabled: isChecking,
            onSelect: () => {
              onCheck(first.name);
            },
          },
          {
            label: "For agents…",
            detail: LEVELS[levelsOf(lists, { ref: source.key, usual: null, zones: ALL_ZONES }).usual],
            icon: GaugeIcon,
            onSelect: () => {
              openSettings("general", source.key);
            },
          },
          "separator",
          {
            label: "Remove…",
            icon: Trash2Icon,
            destructive: true,
            onSelect: () => {
              onAsk({ kind: "remove", skills, group });
            },
          },
        ];
  return (
    <ContextMenu entries={entries} render={<div className="flex h-9 items-center gap-1 pe-1 max-md:h-11" />}>
      <h2 className="flex min-w-0 flex-1">
        <button
          type="button"
          aria-expanded={isOpen}
          className="group/head flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-(--control-radius) px-2 py-1 text-start text-xs font-medium text-faint-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:text-sm"
          onClick={onToggle}
        >
          <span className="min-w-0 truncate">{source === undefined ? name : sourceName(group)}</span>
          <span className="font-normal tabular-nums">{skills.length}</span>
          <FoldChevron
            isOpen={isOpen}
            className={cn("size-3.5 shrink-0", isOpen && "pointer-fine:not-group-hover/head:opacity-0")}
          />
        </button>
      </h2>
      {newer > 0 && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            onAsk({ kind: "choose", group });
          }}
        >
          {Plural.count(newer, "newer version")}
        </Button>
      )}
      {source !== undefined && (
        <MenuButton
          entries={entries()}
          render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${name}`} />}
        >
          <EllipsisIcon />
        </MenuButton>
      )}
    </ContextMenu>
  );
}

/** With its branch, if it is from one that somebody has named. */
const sourceName = ({ name, skills }: SkillsTogether): string => {
  const from = skills[0]?.source;
  return from?._tag === "Repository" && from.ref !== null ? `${name} · ${from.ref}` : name;
};

const TONES: Readonly<Record<Level, string>> = {
  on: "font-medium text-foreground",
  demand: "text-muted-foreground",
  off: "text-faint-foreground",
};

interface SkillRowProps {
  readonly skill: Skill;
  readonly onOpen: () => void;
  readonly onAsk: (asked: Asked) => void;
}

function SkillRow({ skill, onOpen, onAsk }: SkillRowProps) {
  const { name, source, current, newer, problem } = skill;
  const lists = useEquipmentLists();
  const openSettings = useOpenSettings();
  const { usual, elsewhere } = levelsIn(lists, skill);
  const places = [...useElsewhere(skill), ...elsewhere];
  const isOff = usual === "off";
  const toLevel = () => {
    openSettings("general", refOf(SKILL, name));
  };
  const entries = (): ReadonlyArray<MenuEntry> => [
    { label: "Open", icon: EyeIcon, onSelect: onOpen },
    { label: "For agents…", detail: LEVELS[usual], icon: GaugeIcon, onSelect: toLevel },
    {
      label: "Change availability…",
      icon: MapPinIcon,
      onSelect: () => {
        onAsk({ kind: "move", skill });
      },
    },
    {
      label: "Copy name",
      icon: CopyIcon,
      onSelect: () => {
        copyText(name);
      },
    },
    "separator",
    source._tag !== "BuiltIn" && {
      label: "Remove…",
      icon: Trash2Icon,
      destructive: true,
      onSelect: () => {
        onAsk({ kind: "remove", skills: [skill] });
      },
    },
  ];
  return (
    <ContextMenu entries={entries} render={<div />}>
      <ListRow
        id={name}
        mark={<SourceMark kind={source._tag} className={cn(isOff && "opacity-50")} />}
        title={<span className={cn(isOff && "font-normal text-muted-foreground")}>{name}</span>}
        badge={
          (places.length > 0 || newer !== null) && (
            <>
              {newer !== null && <Badge variant="info">Newer version</Badge>}
              {places.length > 0 && (
                <span className="min-w-0 truncate text-xs text-faint-foreground max-md:text-sm">
                  {places.join(" · ")}
                </span>
              )}
            </>
          )
        }
        end={<span className={cn("md:hidden", TONES[usual])}>{LEVELS[usual]}</span>}
        note={<span className={cn(isOff && "text-faint-foreground")}>{current.description}</span>}
        onOpen={onOpen}
        controls={
          <>
            <Tip says={`${LEVEL_HINTS[usual]}. Change it`}>
              <button
                type="button"
                aria-label={`For agents: ${LEVELS[usual]}`}
                className={cn(
                  "w-24 cursor-pointer whitespace-nowrap rounded-md px-2 py-1 text-start text-xs outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:hidden",
                  TONES[usual],
                )}
                onClick={toLevel}
              >
                {LEVELS[usual]}
              </button>
            </Tip>
            <MenuButton
              entries={entries()}
              render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${name}`} />}
            >
              <EllipsisIcon />
            </MenuButton>
          </>
        }
      >
        {problem !== null && <Note tone="warning">{problem}</Note>}
      </ListRow>
    </ContextMenu>
  );
}
