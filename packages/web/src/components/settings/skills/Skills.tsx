import type { EntityScope } from "@loft/domain/EntityScope";
import { calledServer } from "@loft/client/connection/serverTitles";
import * as Effect from "effect/Effect";
import { levelsOf, saidOf } from "@loft/client/equipment/equipment";
import { useSkills } from "@loft/client/queries/lists";
import { useGeneralSettings } from "@loft/client/queries/settings";
import { useCheckSkill, useRemoveSkill, useSetSkillScope } from "@loft/client/queries/skills";
import { useEquipmentLists } from "@loft/client/queries/together";
import { SKILL, refOf } from "@loft/domain/Equipment";
import type { Level } from "@loft/domain/Equipment";
import { changedBy } from "@loft/domain/SettingsChange";
import { describeSource } from "@loft/domain/Skill";
import type { Skill } from "@loft/domain/Skill";
import { ALL_ZONES } from "@loft/domain/Zones";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useFormDrafts } from "@loft/plugin/kit/FormDraft";
import { Things } from "@loft/ui/Things";
import { Button } from "@loft/ui/button";
import { DialogPresence, Modal, ModalForm } from "@loft/ui/dialogs";
import { fromOrReset, OpenSource, Override, SectionSource } from "@loft/ui/settingsLayout";
import { Note } from "@loft/ui/notes";
import * as Plural from "@loft/utils/Plural";
import { BookOpenTextIcon, ListChecksIcon, RefreshCwIcon, MapPinIcon } from "lucide-react";
import { useState } from "react";

import { EntityScopeField, useScopeLabel } from "#/components/settings/EntityScopeField.tsx";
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

const skillsOf = (row: SkillRow): ReadonlyArray<Skill> => (row._tag === "Source" ? row.skills : [row.skill]);

function Skills() {
  const { shown: settings, local, change } = useGeneralSettings();
  const lists = { ...useEquipmentLists(), settings };
  const skills = useSkills();
  const [moving, setMoving] = useState<Skill>();
  const scopeLabel = useScopeLabel();
  const openSource = useOpenSource();
  const check = useCheckSkill();
  const remove = useRemoveSkill();
  const drafts = useFormDrafts("skill", ({ name = "", description }) => ({ title: name, detail: description }));
  const folded = useFoldedGroups();
  const [choosing, setChoosing] = useState<Extract<SkillRow, { readonly _tag: "Source" }>>();

  const rows = skillRows(
    skills,
    ({ source, current }) => `${describeSource(source, calledServer)} · ${versionText(current)}`,
  ).map((row) => {
    const ref = spokenOf(row);
    const instance = lists.equipment.find((one) => one.ref === ref);
    const levels = levelsOf(lists, instance ?? { ref, usual: null, zones: ALL_ZONES });
    const say = (level: Level | undefined) => change(changedBy(settings, { equipment: { [ref]: level ?? null } }));
    const { onReset } = fromOrReset(local.equipment?.[ref], levels.source, () => say(undefined));
    return Object.assign({}, row, levels, { ref, name: nameOfRow(row), say, onReset });
  });

  /** What settings say of a row, and of what goes with it, each with what it is said of. */
  const saidOfAll = (row: SkillRow) =>
    rows
      .filter((one) => one === row || (row._tag === "Source" && one._tag === "Skill" && row.skills.includes(one.skill)))
      .flatMap((one) => {
        const words = saidOf(lists, one.ref);
        return words.length === 0 ? [] : [`${one.name} ${words.join(", ")}`];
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
        nameOf={(row) => row.name}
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
          [row._tag === "Source" ? describeGroup(row) : `${scopeLabel(row.skill)} · ${row.detail}`, ...row.elsewhere]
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
        wordsOf={(row) => row.ref}
        saysOf={(row) => (row._tag === "Source" ? [] : [row.skill.current.description])}
        onReset={(row) => row.onReset}
        control={(row) => {
          const { usual, source } = row;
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
                  <SectionSource title={row.name} from={source} />
                </OpenSource>
              )}
              <Override from={source}>
                <LevelSelect
                  label={`For agents: ${row.name}`}
                  isSaid={settings.equipment?.[row.ref] !== undefined}
                  level={usual}
                  onSay={row.say}
                />
              </Override>
            </>
          );
        }}
        entries={(row) => {
          const [first] = skillsOf(row);
          return [
            row._tag === "Skill" && {
              label: "Change availability…",
              icon: MapPinIcon,
              onSelect: () => {
                setMoving(row.skill);
              },
            },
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
        {moving === undefined ? undefined : <Availability skill={moving} onClose={() => setMoving(undefined)} />}
      </DialogPresence>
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

function Availability({ skill, onClose }: { readonly skill: Skill; readonly onClose: () => void }) {
  const [scope, setScope] = useState<EntityScope>(() =>
    skill.projectId === undefined ? { zones: skill.zones ?? ALL_ZONES } : { projectId: skill.projectId },
  );
  const change = useSetSkillScope(skill.name);
  return (
    <Modal onClose={onClose}>
      <ModalForm
        title={`Change availability of ${skill.name}`}
        action="Save"
        onSubmit={() => change.run(scope)}
        onSaved={onClose}
        onCancel={onClose}
      >
        <EntityScopeField value={scope} onChange={setScope} />
      </ModalForm>
    </Modal>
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
