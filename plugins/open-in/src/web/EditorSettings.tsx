import type { Environment } from "@loft/domain/Environment";
import { settingsParts } from "@loft/domain/SettingsPart";
import { useEnvironments } from "@loft/plugin/client/known";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { Select } from "@loft/ui/select";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useState } from "react";

import { EDITORS } from "../client/editors.ts";
import type { Way } from "../client/editors.ts";
import { keep, useKept } from "./kept.ts";
import { OpenInDialog } from "./laterDialogs.ts";

export const SETTINGS = settingsParts({
  openIn: { title: "On this device", words: "open in an editor ssh" },
  editor: { title: "Editor", words: "ide vscode cursor zed ssh terminal" },
});

const inWords = (way: Way): string => (way._tag === "Here" ? "This computer" : `Reached as ${way.host}`);

/** Which editor, and the environments that this computer reaches in another way than by `loft ssh`. */
export function EditorSettings() {
  const kept = useKept();
  const environments = useEnvironments();
  const [changed, setChanged] = useState<Environment>();
  return (
    <SettingsSection {...SETTINGS.openIn}>
      <SettingsRow
        {...SETTINGS.editor}
        control={
          <Select
            aria-label={SETTINGS.editor.title}
            className="w-36"
            options={EDITORS.map(({ id, name }) => [id, name] as const)}
            value={kept.editor}
            onChange={(editor) => {
              keep({ ...kept, editor });
            }}
          />
        }
      />
      {environments.map((environment) => {
        const way = kept.ways[environment.id];
        return (
          way !== undefined && (
            <SettingsRow
              key={environment.id}
              id={environment.id}
              title={environment.name}
              description={inWords(way)}
              control={
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={`Change how ${environment.name} is reached`}
                  onClick={() => {
                    setChanged(environment);
                  }}
                >
                  Change…
                </Button>
              }
            />
          )
        );
      })}
      <DialogPresence>
        {changed === undefined ? undefined : (
          <OpenInDialog
            place={{ environment: changed }}
            isOnlyKept
            onClose={() => {
              setChanged(undefined);
            }}
          />
        )}
      </DialogPresence>
    </SettingsSection>
  );
}
