import { settingsParts } from "@loft/domain/SettingsPart";
import { withSaid } from "@loft/domain/SettingsChange";
import type { Chosen } from "@loft/domain/Theme";
import { Choice } from "@loft/ui/Choice";
import { Problem } from "@loft/ui/notes";
import { fromOrReset, OpenSource, SectionSource, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { ShownMark } from "@loft/ui/ShownThing";
import { MessagesSquareIcon } from "lucide-react";
import { useState } from "react";

import { appearance, useChosen } from "#/appearance/appearance.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { useStoredSettings, usePlaceSettings, OnlyEverywhere } from "#/components/settings/place.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { ASKED_FIELDS, ASKED_ORDER } from "#/components/view/AskedFields.tsx";
import type { Asked, AskedFieldSpec } from "#/components/view/AskedFields.tsx";
import { sceneOf } from "#/components/view/pictured.ts";
import type { Scene } from "#/components/view/pictured.ts";
import { ChoiceLine, FieldsOf } from "#/components/view/ViewFields.tsx";
import { ViewSettings } from "#/components/view/ViewSettings.tsx";
import { VIEW_WORDS } from "#/components/view/words.ts";

const PARTS = settingsParts({
  view: {
    title: "View",
    description: "What of an agent's work threads show. What isn't in sight is one press away.",
    words: VIEW_WORDS,
  },
  said: { title: "Answers and questions" },
  answers: { title: "Answers", words: "streaming live word by word paragraph chunks whole at once writing fade" },
  questions: { title: "Questions", words: "ask agent tabs list layout one at a time all at once" },
  answeredQuestions: { title: "Answered questions", words: "ask agent answers message quote row line fold" },
});

interface AskedFieldProps<Of extends Asked> {
  readonly of: Of;
  readonly onScene: (scene: Scene) => void;
}
/** One of them: a line of the fields beside the picture, or a row of its own while somebody searches. */
function AskedField<Of extends Asked>({ of, onScene }: AskedFieldProps<Of>) {
  const { icon, moment, options }: AskedFieldSpec<Of> = ASKED_FIELDS[of];
  const value = useChosen()[of];
  const isSearched = useIsSearched();
  const { id, title } = PARTS[of];
  const choice = {
    options,
    value,
    onChange: (next: Chosen[Of]) => {
      onScene(sceneOf(moment));
      appearance.choose({ [of]: next });
    },
  };
  return isSearched ? (
    <SettingsRow {...PARTS[of]} control={<Choice label={title} size="sm" {...choice} />} />
  ) : (
    <div data-setting={id} className="relative rounded-md">
      <ShownMark id={id} />
      <ChoiceLine name={title} icon={icon} {...choice} />
    </div>
  );
}

/** How much of a thread is there, with a picture of the moment that the last choice is about. */
function View() {
  const { settings, kind, inherited, change, problem } = usePlaceSettings();
  const stored = useStoredSettings();
  const openSource = useOpenSource("view");
  const reset = () => change(withSaid(settings, { view: undefined }));
  const [scene, setScene] = useState(() => sceneOf("done"));
  const isSearched = useIsSearched();
  const asked = ASKED_ORDER.map((of) => <AskedField key={of} of={of} onScene={setScene} />);
  return (
    <>
      <Problem error={problem} />
      <OpenSource value={openSource}>
        <SettingsSection
          {...PARTS.view}
          isChanged={stored.view !== undefined}
          plain
          action={
            <SectionSource title={PARTS.view.title} {...fromOrReset(settings.view, inherited.view?.source, reset)} />
          }
        >
          <ViewSettings
            says={settings.view ?? inherited.view?.value ?? {}}
            from={inherited.view?.source}
            scene={scene}
            onScene={setScene}
            onSay={(view) => {
              // An explicit Normal overrides a different look from above.
              if (Object.keys(view).length === 0 && (kind !== "global" || inherited.view !== undefined)) {
                change({ ...settings, view: { look: "normal" } });
              } else {
                change(withSaid(settings, { view }));
              }
            }}
          >
            {!isSearched && kind === "global" && (
              <div data-setting={PARTS.said.id} className="relative">
                <ShownMark id={PARTS.said.id} />
                <FieldsOf title={PARTS.said.title}>{asked}</FieldsOf>
              </div>
            )}
          </ViewSettings>
        </SettingsSection>
      </OpenSource>
      {isSearched && (
        <OnlyEverywhere>
          <SettingsSection {...PARTS.said}>{asked}</SettingsSection>
        </OnlyEverywhere>
      )}
    </>
  );
}

export const viewPage: OwnPage = {
  name: "view",
  isByPlace: true,
  title: "Thread view",
  icon: MessagesSquareIcon,
  words: "conversation messages timeline chat",
  parts: Object.values(PARTS),
  body: View,
};
