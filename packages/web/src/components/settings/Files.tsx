import { unheard } from "@loft/utils/answering";
import { useStorages } from "@loft/client/queries/storages";
import { useGeneralSettings } from "@loft/client/queries/settings";
import type * as Settings from "@loft/domain/FileSettings";
import { CLEAN_DAYS, COPY_MB, COPY_UP_TO_MB, KEEP_DAYS } from "@loft/domain/FileSettings";
import { withSaid } from "@loft/domain/SettingsChange";
import type { Saying } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import type { Storage } from "@loft/domain/Storage";
import { NumberSetting } from "@loft/ui/NumberSetting";
import { Problem } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { FilesIcon } from "lucide-react";

import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { STORAGES, Storages } from "#/components/settings/storages/Storages.tsx";

const PARTS = settingsParts({
  files: { title: "Files", words: "attachments uploads images archives" },
  copyUpToMb: {
    title: "Copy up to, MB",
    description: "Files that agents show, up to this size. Larger ones stay in their environment, except images.",
    words: "link threshold size limit large",
  },
  keepDays: {
    title: "Delete files",
    description: "After this many days, except in pinned projects. 0 means never.",
    words: "retention old age remove clean up attachments",
  },
  cleanThreadsAfterDays: {
    title: "Clean up old threads",
    description: "Deletes the output of tools in settled projects. Messages stay.",
    words: "retention delete remove space database sessions commands terminals",
  },
});

const NEVER = "never";
const CLEANINGS = [
  [NEVER, "Never"] as const,
  ...CLEAN_DAYS.map((days) => [String(days), `After ${days} days`] as const),
];
const NONE: ReadonlyArray<Storage> = [];

/** What becomes of files, and where they are. */
function FileSettings() {
  const { shown, changed, problem } = useGeneralSettings();
  const { files = {} } = shown;
  const say = (change: Saying<Settings.FileSettings>) => changed(withSaid(shown, { files: withSaid(files, change) }));
  return (
    <>
      <Problem error={problem} />
      <SettingsSection {...PARTS.files}>
        <NumberSetting
          isKept
          part={PARTS.copyUpToMb}
          said={files.copyUpToMb}
          above={undefined}
          usual={COPY_UP_TO_MB}
          {...COPY_MB}
          onSay={(copyUpToMb) => say({ copyUpToMb })}
        />
        <NumberSetting
          isKept
          part={PARTS.keepDays}
          said={files.keepDays}
          above={undefined}
          usual={0}
          {...KEEP_DAYS}
          onSay={(keepDays) => say({ keepDays })}
        />
        <SettingsRow
          {...PARTS.cleanThreadsAfterDays}
          control={
            <Select
              aria-label={PARTS.cleanThreadsAfterDays.title}
              value={String(files.cleanThreadsAfterDays ?? NEVER)}
              options={CLEANINGS}
              onChange={(chosen) => {
                unheard(say({ cleanThreadsAfterDays: CLEAN_DAYS.find((days) => String(days) === chosen) }));
              }}
            />
          }
        />
      </SettingsSection>
      <Storages />
    </>
  );
}

export const filesPage: OwnPage = {
  name: "files",
  title: "Storage",
  icon: FilesIcon,
  words: "attachments files server",
  Things: thingsOf(
    () => useStorages().data ?? NONE,
    (all) => all.map(({ id, name }) => ({ key: id, title: name })),
  ),
  parts: [...Object.values(PARTS), STORAGES],
  body: FileSettings,
};
