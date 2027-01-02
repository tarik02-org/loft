import { calledServer } from "@loft/client/connection/serverTitles";
import { levelsOf } from "@loft/client/equipment/equipment";
import { useSkills } from "@loft/client/queries/lists";
import { useCheckSkill, useRemoveSkill } from "@loft/client/queries/skills";
import { useEquipmentLists } from "@loft/client/queries/together";
import { refOf, SKILL } from "@loft/domain/Equipment";
import { PAGES } from "@loft/domain/settingsPages";
import { describeSource, groupFrom } from "@loft/domain/Skill";
import type { Skill } from "@loft/domain/Skill";
import { ALL_ZONES } from "@loft/domain/Zones";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useView } from "@loft/plugin/client/view";
import { useFormDrafts } from "@loft/plugin/kit/FormDraft";
import { ListSearch } from "@loft/plugin/kit/ListSearch";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { Note } from "@loft/ui/notes";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { ShownThing } from "@loft/ui/ShownThing";
import { Things } from "@loft/ui/Things";
import * as Plural from "@loft/utils/Plural";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { BookOpenTextIcon, ListChecksIcon, MapPinIcon, RefreshCwIcon } from "lucide-react";
import { useContext, useState } from "react";

import { EquipmentLevel } from "#/components/equipment/EquipmentLevel.tsx";
import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { useScopeLabel } from "#/components/settings/EntityScopeField.tsx";
import { useFoldedGroups } from "#/components/settings/foldedGroups.ts";
import { AddSkillsDialog } from "#/components/skills/AddSkillsDialog.tsx";
import { Availability } from "#/components/skills/Availability.tsx";
import { removalWarning } from "#/components/skills/removal.ts";
import { SourceDialog } from "#/components/skills/SourceDialog.tsx";
import { versionText } from "#/components/skills/skillFiles.ts";
import { describeGroup, nameOfRow, skillRows, spokenOf } from "#/components/skills/skillRows.ts";
import type { SkillRow } from "#/components/skills/skillRows.ts";

const skillsOf = (row: SkillRow): ReadonlyArray<Skill> => (row._tag === "Source" ? row.skills : [row.skill]);

function Skills() {
  const lists = useEquipmentLists();
  const skills = useSkills();
  const [moving, setMoving] = useState<Skill>();
  const scopeLabel = useScopeLabel();
  const openSettings = useOpenSettings();
  const check = useCheckSkill();
  const remove = useRemoveSkill();
  const drafts = useFormDrafts("skill", ({ name = "", description }) => ({ title: name, detail: description }));
  const folded = useFoldedGroups();
  const [choosing, setChoosing] = useState<Extract<SkillRow, { readonly _tag: "Source" }>>();
  const [typed, setTyped] = useView("skills/words", Schema.String, "");
  const shown = useContext(ShownThing);

  const rows = skillRows(
    skills,
    ({ source, current }) => `${describeSource(source, calledServer)} · ${versionText(current)}`,
  ).map((row) => {
    const ref = spokenOf(row);
    const instance = lists.equipment.find((one) => one.ref === ref);
    const { elsewhere } = levelsOf(lists, instance ?? { ref, usual: null, zones: ALL_ZONES });
    const place = row._tag === "Source" ? describeGroup(row) : `${scopeLabel(row.skill)} · ${row.detail}`;
    return Object.assign({}, row, {
      ref,
      key: row._tag === "Source" ? row.group.key : row.skill.name,
      name: nameOfRow(row),
      detail: [place, ...elsewhere].filter((part) => part !== "").join(" · "),
    });
  });
  const words = SearchWords.of(useIsSearched() ? "" : typed);
  const isSearched = words.length > 0;
  const found = new Set(
    rows
      .filter(({ key, name, detail }) => key === shown.id || SearchWords.areIn(`${name} ${detail}`, words))
      .flatMap((row) => (row._tag === "Source" ? [row.key] : [row.key, groupFrom(row.skill.source)?.key])),
  );

  return (
    <>
      <Things
        compact
        id={null}
        title="Skills"
        description="Instructions for certain tasks. Agents read them when they need them."
        learnMore="Loft checks for newer versions once a day. Nothing changes until you review and accept them."
        empty={skills.length === 0 ? "No skills yet." : "No results"}
        filter={
          skills.length > 0 && (
            <ListSearch
              what="skills"
              words={typed}
              onWords={setTyped}
              groups={[]}
              chosen={[]}
              onChoose={() => undefined}
            />
          )
        }
        things={rows.filter(({ key }) => found.has(key))}
        error={check.error}
        keyOf={({ key }) => key}
        nameOf={({ name }) => name}
        isWithin={(row) => row._tag === "Skill" && row.isWithin}
        foldOf={(row) =>
          row._tag === "Skill"
            ? undefined
            : {
                isOpen: isSearched || !folded.has(row.group.key),
                onToggle: () => {
                  folded.toggle(row.group.key);
                },
              }
        }
        detail={({ detail }) => detail}
        state={(row) => (
          <EquipmentLevel {...(row._tag === "Source" ? { group: row.ref } : { page: "skills", row: row.skill.name })} />
        )}
        warning={(row) =>
          row._tag === "Source"
            ? removalWarning(
                lists,
                row.skills.map(({ name }) => name),
                row.group,
              )
            : removalWarning(lists, [row.skill.name])
        }
        wordsOf={(row) => row.ref}
        saysOf={(row) => (row._tag === "Source" ? [] : [row.skill.current.description])}
        control={(row) => {
          const newer = row._tag === "Source" ? row.skills.filter((skill) => skill.newer !== null).length : 0;
          return (
            newer > 0 &&
            row._tag === "Source" && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setChoosing(row);
                }}
              >
                Newer versions: {newer}
              </Button>
            )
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
        isLasting={(row) => row._tag === "Skill" && row.skill.source._tag === "BuiltIn"}
        onOpen={(row) => {
          if (row._tag === "Skill") {
            openSettings("skills", row.skill.name);
          }
        }}
        dialog={(_, onClose) => <AddSkillsDialog onClose={onClose} />}
        drafts={{
          all: drafts.filter(({ title, detail = "" }) => SearchWords.areIn(`${title} ${detail}`, words)),
          dialog: (draftId, onClose) => <AddSkillsDialog draftId={draftId} onClose={onClose} />,
        }}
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

export const skillsPage: OwnPage = {
  ...PAGES.skills,
  icon: BookOpenTextIcon,
  Things: thingsOf(useSkills, (skills) =>
    skills.map(({ name, current }) => ({
      key: name,
      title: name,
      words: `${refOf(SKILL, name)} ${current.description}`,
    })),
  ),
  body: Skills,
};
