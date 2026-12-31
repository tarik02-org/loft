import { useGeneralSettings } from "@loft/client/queries/settings";
import { withSaid } from "@loft/domain/SettingsChange";
import type { TextOptionRowProps } from "@loft/plugin/kit/OptionRows";
import { Problem } from "@loft/ui/notes";
import { SettingsRow } from "@loft/ui/settingsLayout";

import { Instructions } from "#/components/settings/SettingsFields.tsx";

/** A text that a plugin goes by, everywhere. */
export function TextOptionRow({ name, part, placeholder }: TextOptionRowProps) {
  const { shown, changed, problem } = useGeneralSettings();
  const said = shown.pluginOptions?.[name];
  return (
    <>
      <SettingsRow {...part}>
        <Instructions
          label={part.title}
          placeholder={placeholder}
          rows={3}
          kept={typeof said === "string" ? said : ""}
          onTell={(text) => {
            const pluginOptions = withSaid(shown.pluginOptions ?? {}, {
              [name]: text.trim() === "" ? undefined : text,
            });
            return changed(withSaid(shown, { pluginOptions }));
          }}
        />
      </SettingsRow>
      <Problem error={problem} />
    </>
  );
}
