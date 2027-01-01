import { useGeneralSettings } from "@loft/client/queries/settings";
import { withSaid } from "@loft/domain/SettingsChange";
import type { TextOptionRowProps } from "@loft/plugin/kit/OptionRows";
import { Problem } from "@loft/ui/notes";
import { Override, SettingsRow } from "@loft/ui/settingsLayout";

import { Instructions } from "#/components/settings/SettingsFields.tsx";

/** A text that a plugin goes by, everywhere. */
export function TextOptionRow({ name, part, placeholder }: TextOptionRowProps) {
  const { shown, inherited, changed, problem } = useGeneralSettings();
  const above = shown.pluginOptions?.[name] === undefined ? inherited.pluginOptions.get(name) : undefined;
  const said = shown.pluginOptions?.[name] ?? above?.value;
  return (
    <>
      <SettingsRow {...part} from={above?.source}>
        <Override from={above?.source}>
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
        </Override>
      </SettingsRow>
      <Problem error={problem} />
    </>
  );
}
