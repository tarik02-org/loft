import { useGeneralSettings } from "@loft/client/queries/settings";
import { changedBy } from "@loft/domain/SettingsChange";
import type { TextOptionRowProps } from "@loft/plugin/kit/OptionRows";
import { Problem } from "@loft/ui/notes";
import { Override, SettingsRow } from "@loft/ui/settingsLayout";

import { Instructions } from "#/components/settings/SettingsFields.tsx";

/** A text that a plugin goes by, everywhere. */
export function TextOptionRow({ name, part, placeholder }: TextOptionRowProps) {
  const { shown, inherited, changed, problem } = useGeneralSettings();
  const own = shown.pluginOptions?.[name];
  const above = own === undefined ? inherited.pluginOptions.get(name) : undefined;
  const said = own ?? above?.value;

  return (
    <>
      <SettingsRow {...part} from={above?.source}>
        <Override from={above?.source}>
          <Instructions
            label={part.title}
            placeholder={placeholder}
            rows={3}
            kept={typeof said === "string" ? said : ""}
            onTell={(text) =>
              changed(changedBy(shown, { pluginOptions: { [name]: text.trim() === "" ? null : text } }))
            }
          />
        </Override>
      </SettingsRow>
      <Problem error={problem} />
    </>
  );
}
