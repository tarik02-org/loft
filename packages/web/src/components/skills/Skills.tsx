import { useSkills } from "@loft/client/queries/lists";
import { refOf, SKILL } from "@loft/domain/Equipment";
import { PAGES } from "@loft/domain/settingsPages";
import { Things } from "@loft/ui/Things";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { BookOpenTextIcon } from "lucide-react";

import { EquipmentLevel } from "#/components/equipment/EquipmentLevel.tsx";
import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { SkillList } from "#/components/skills/SkillList.tsx";

/** Among what a search of the settings has found: each leads to its own page. */
function Found() {
  const openSettings = useOpenSettings();
  return (
    <Things
      id={null}
      title="Skills"
      description="Instructions for certain tasks. Agents read them when they need them."
      empty="No skills yet."
      things={useSkills()}
      keyOf={({ name }) => name}
      nameOf={({ name }) => name}
      detail={({ current }) => current.description}
      wordsOf={({ name }) => refOf(SKILL, name)}
      iconOf={() => BookOpenTextIcon}
      state={({ name }) => <EquipmentLevel page="skills" row={name} isAlone />}
      onOpen={({ name }) => {
        openSettings("skills", name);
      }}
    />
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
  body: () => (useIsSearched() ? <Found /> : <SkillList />),
};
