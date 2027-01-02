import { unheard } from "@loft/utils/answering";
import { useStorages } from "@loft/client/queries/storages";
import { useGeneralSettings } from "@loft/client/queries/settings";
import type * as Settings from "@loft/domain/FileSettings";
import { CLEAN_DAYS, COPY_MB, COPY_UP_TO_MB, KEEP_DAYS } from "@loft/domain/FileSettings";
import { withSaid } from "@loft/domain/SettingsChange";
import type { Saying } from "@loft/domain/SettingsChange";
import type { Storage } from "@loft/domain/Storage";
import { FILES as PARTS, PAGES } from "@loft/domain/settingsPages";
import { NumberSetting } from "@loft/ui/NumberSetting";
import { Problem } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { FilesIcon } from "lucide-react";

import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { Storages } from "#/components/settings/storages/Storages.tsx";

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
  ...PAGES.files,
  icon: FilesIcon,
  Things: thingsOf(
    () => useStorages().data ?? NONE,
    (all) => all.map(({ id, name }) => ({ key: id, title: name })),
  ),
  parts: Object.values(PARTS),
  body: FileSettings,
};
