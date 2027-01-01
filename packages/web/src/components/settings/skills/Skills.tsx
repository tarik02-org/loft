import * as Effect from "effect/Effect";
import { levelsOf, saidOf } from "@loft/client/equipment/equipment";
import { useSettings, useSkills } from "@loft/client/queries/lists";
import { useSettingsOf } from "@loft/client/queries/settings";
import { useCheckSkill, useRemoveSkill } from "@loft/client/queries/skills";
import { useEquipmentLists } from "@loft/client/queries/together";
import { SKILL, refOf } from "@loft/domain/Equipment";
import type { Level } from "@loft/domain/Equipment";
import { withSaid } from "@loft/domain/SettingsChange";
import { describeSource } from "@loft/domain/Skill";
import type { Skill } from "@loft/domain/Skill";
import { ALL_ZONES } from "@loft/domain/Zones";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useFormDrafts } from "@loft/plugin/kit/FormDraft";
import { Things } from "@loft/ui/Things";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { OpenSource, Override, SectionSource } from "@loft/ui/settingsLayout";
import { Note } from "@loft/ui/notes";
import * as Plural from "@loft/utils/Plural";
import { BookOpenTextIcon, ListChecksIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { useFoldedGroups } from "#/components/settings/foldedGroups.ts";
import { LevelSelect } from "#/components/settings/LevelSelect.tsx";
import { AddSkillsDialog } from "#/components/settings/skills/AddSkillsDialog.tsx";
import { SkillDialog } from "#/components/settings/skills/SkillDialog.tsx";
import { SourceDialog } from "#/components/settings/skills/SourceDialog.tsx";
import { versionText } from "#/components/settings/skills/skillFiles.ts";
import { describeGroup, spokenOf, nameOfRow, skillRows } from "#/components/settings/skills/skillRows.ts";
import type { SkillRow } from "#/components/settings/skills/skillRows.ts";
import { calledServer } from "@loft/client/connection/serverTitles";

const EVERYWHERE = { kind: "global", id: null } as const;
const skillsOf = (row: SkillRow): ReadonlyArray<Skill> => (row._tag === "Source" ? row.skills : [row.skill]);

function Skills() {
  const lists = useEquipmentLists();
  const skills = useSkills();
  const openSource = useOpenSource();
  const { shown: settings, change } = useSettingsOf(EVERYWHERE, useSettings());
  const { equipment: said = {} } = settings;
  const check = useCheckSkill();
  const remove = useRemoveSkill();
  const drafts = useFormDrafts("skill", ({ name = "", description }) => ({ title: name, detail: description }));
  const folded = useFoldedGroups();
  const [choosing, setChoosing] = useState<Extract<SkillRow, { readonly _tag: "Source" }>>();
  const levels = new Map<string, ReturnType<typeof levelsOf>>();
  const levelsAt = (row: SkillRow) => {
    const key = spokenOf(row);
    const known = levels.get(key);
    if (known !== undefined) {
      return known;
    }
    const instance = lists.equipment.find(({ ref }) => ref === key);
    const level = levelsOf({ ...lists, settings }, instance ?? { ref: key, usual: null, zones: ALL_ZONES });
    levels.set(key, level);
    return level;
  };
  const say = (row: SkillRow, level: Level | undefined) => {
    change({ equipment: withSaid(said, { [spokenOf(row)]: level }) });
  };
  const rows = skillRows(
    skills,
    ({ source, current }) => `${describeSource(source, calledServer)} · ${versionText(current)}`,
  );
  /** What settings say of a row, and of what goes with it, each with what it is said of. */
  const saidOfAll = (row: SkillRow) =>
    rows
      .filter((one) => one === row || (row._tag === "Source" && one._tag === "Skill" && row.skills.includes(one.skill)))
      .flatMap((one) => {
        const words = saidOf({ ...lists, settings }, spokenOf(one));
        return words.length === 0 ? [] : [`${nameOfRow(one)} ${words.join(", ")}`];
      });
  return (
    <>
      <Things
        id={null}
        title="Skills"
        description="Instructions for certain tasks. Agents read them when they need them."
        learnMore="Loft checks for newer versions once a day. Nothing changes until you review and accept them."
        empty="No skills yet."
        things={rows}
        error={check.error}
        keyOf={(row) => (row._tag === "Source" ? row.group.key : row.skill.name)}
        nameOf={nameOfRow}
        isWithin={(row) => row._tag === "Skill" && row.isWithin}
        foldOf={(row) =>
          row._tag === "Skill"
            ? undefined
            : {
                isOpen: !folded.has(row.group.key),
                onToggle: () => {
                  folded.toggle(row.group.key);
                },
              }
        }
        detail={(row) =>
          [row._tag === "Source" ? describeGroup(row) : row.detail, ...levelsAt(row).elsewhere]
            .filter((part) => part !== "")
            .join(" · ")
        }
        warning={(row) => {
          const names = skillsOf(row).map(({ name }) => name);
          const spoken = saidOfAll(row);
          return [
            row._tag === "Source"
              ? `Agents can no longer use these: ${names.join(", ")}.`
              : "Agents can no longer use it.",
            ...(spoken.length === 0 ? [] : [`These settings are deleted: ${spoken.join("; ")}.`]),
          ].join(" ");
        }}
        wordsOf={spokenOf}
        saysOf={(row) => (row._tag === "Source" ? [] : [row.skill.current.description])}
        onReset={(row) =>
          said[spokenOf(row)] === undefined || levelsAt(row).source?.enforced
            ? undefined
            : () => {
                say(row, undefined);
              }
        }
        control={(row) => {
          const { usual, source } = levelsAt(row);
          const newer = row._tag === "Source" ? row.skills.filter((skill) => skill.newer !== null).length : 0;
          return (
            <>
              {newer > 0 && row._tag === "Source" && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setChoosing(row);
                  }}
                >
                  Newer versions: {newer}
                </Button>
              )}
              {source?.kind === "preset" && (
                <OpenSource value={openSource}>
                  <SectionSource title={nameOfRow(row)} from={source} />
                </OpenSource>
              )}
              <Override from={source}>
                <LevelSelect
                  label={`For agents: ${nameOfRow(row)}`}
                  isSaid={said[spokenOf(row)] !== undefined}
                  level={usual}
                  onSay={(level) => {
                    say(row, level);
                  }}
                />
              </Override>
            </>
          );
        }}
        entries={(row) => {
          const [first] = skillsOf(row);
          return [
            row._tag === "Source" && {
              label: "Choose skills…",
              icon: ListChecksIcon,
              onSelect: () => {
                setChoosing(row);
              },
            },
            row._tag === "Source" &&
              first !== undefined && {
                label: "Check for newer versions",
                icon: RefreshCwIcon,
                disabled: check.isPending,
                onSelect: () => {
                  check.mutate(first.name, { failed: SHOWN_HERE });
                },
              },
          ];
        }}
        more={(row) => {
          const problem = row._tag === "Skill" ? row.skill.problem : null;
          return (
            problem !== null && (
              <div className="pt-1.5">
                <Note tone="warning">{problem}</Note>
              </div>
            )
          );
        }}
        opens={(row) => (row._tag === "Skill" && row.skill.source._tag === "Own" ? "change" : "look")}
        isLasting={(row) => row._tag === "Skill" && row.skill.source._tag === "BuiltIn"}
        dialog={(row, onClose) =>
          row?._tag === "Skill" ? (
            <SkillDialog skill={row.skill} onClose={onClose} />
          ) : (
            <AddSkillsDialog onClose={onClose} />
          )
        }
        drafts={{ all: drafts, dialog: (draftId, onClose) => <AddSkillsDialog draftId={draftId} onClose={onClose} /> }}
        calledInFull={(row) =>
          row._tag === "Source" ? `${Plural.count(row.skills.length, "skill")} from ${row.group.name}` : row.skill.name
        }
        onRemove={(row) => {
          const [first, ...others] = skillsOf(row).map(({ name }) => name);
          return first === undefined ? Effect.void : remove.run([first, ...others]);
        }}
      />
      <DialogPresence>
        {choosing === undefined ? undefined : (
          <SourceDialog
            key={choosing.group.key}
            name={choosing.group.name}
            skills={choosing.skills}
            onClose={() => {
              setChoosing(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

export const skillsPage: OwnPage = {
  name: "skills",
  title: "Skills",
  icon: BookOpenTextIcon,
  words: "instructions SKILL.md import repository upload write version",
  Things: thingsOf(useSkills, (skills) =>
    skills.map(({ name, current }) => ({
      key: name,
      title: name,
      words: `${refOf(SKILL, name)} ${current.description}`,
    })),
  ),
  body: Skills,
};
