import { useLicense, useLicenses } from "@loft/client/queries/licenses";
import type { Listed } from "@loft/domain/Licenses";
import { settingsParts } from "@loft/domain/SettingsPart";
import { LicenseDialog, LicenseList } from "@loft/ui/Licenses";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { DialogPresence } from "@loft/ui/dialogs";
import { Unread } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { ScaleIcon } from "lucide-react";
import { useState } from "react";

import type { OwnPage } from "#/components/frame/page.ts";
import { host } from "#/host/here.ts";

const PARTS = settingsParts({
  loft: { title: "Loft", words: "license mit open source copyright" },
  desktop: { title: "Desktop app", words: "license electron chromium notices" },
  others: { title: "Third-party software", words: "licenses notices open source copyright third party packages" },
});
const OWN = { name: PARTS.loft.title, version: "", license: "MIT" };

/** The terms of Loft, and of what others made that is in it. */
function Licenses() {
  // The search draws this page as well, and has no use for all of that.
  return useIsSearched() ? (
    <SettingsSection id={null} title="Licenses">
      <SettingsRow {...PARTS.loft} />
      <SettingsRow {...PARTS.others} />
    </SettingsSection>
  ) : (
    <AllLicenses />
  );
}

function AllLicenses() {
  const { data, error } = useLicenses();
  const [open, setOpen] = useState<Listed>();
  const close = () => {
    setOpen(undefined);
  };
  if (data === undefined) {
    return error === null ? (
      <SettingsOutline
        sections={[
          { count: 1, hasDetail: false },
          { ...PARTS.others, hasDetail: false },
        ]}
      />
    ) : (
      <Unread error={error} />
    );
  }
  return (
    <>
      <SettingsSection id={null} title="Licenses">
        <SettingsRow
          {...PARTS.loft}
          state={<span className="text-xs text-muted-foreground">{OWN.license}</span>}
          onOpen={() => {
            setOpen(OWN);
          }}
        />
        {host.showLicenses !== undefined && <SettingsRow {...PARTS.desktop} onOpen={host.showLicenses} />}
      </SettingsSection>
      <SettingsSection {...PARTS.others} plain>
        <LicenseList all={data.others} onOpen={setOpen} />
      </SettingsSection>
      <DialogPresence>
        {open === undefined ? undefined : open === OWN ? (
          <LicenseDialog one={OWN} noted={{ texts: [data.loft] }} onClose={close} />
        ) : (
          <OpenLicense one={open} onClose={close} />
        )}
      </DialogPresence>
    </>
  );
}

function OpenLicense({ one, onClose }: { readonly one: Listed; readonly onClose: () => void }) {
  const { data, error } = useLicense(one);
  return <LicenseDialog one={one} noted={data} error={error} onClose={onClose} />;
}

export const licensesPage: OwnPage = {
  name: "licenses",
  title: "Licenses",
  icon: ScaleIcon,
  words: "license notices open source copyright third party",
  parts: [PARTS.loft, PARTS.others],
  body: Licenses,
};
