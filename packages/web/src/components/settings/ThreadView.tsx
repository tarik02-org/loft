import { useGeneralSettings } from "@loft/client/queries/settings";
import { settingsParts } from "@loft/domain/SettingsPart";
import { withSaid } from "@loft/domain/SettingsChange";
import type { Chosen } from "@loft/domain/Theme";
import { Choice } from "@loft/ui/Choice";
import { Problem } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { ShownMark } from "@loft/ui/ShownThing";
import { CircleQuestionMarkIcon, MessageSquareCheckIcon, MessagesSquareIcon, PencilLineIcon } from "lucide-react";
import { useState } from "react";

import { appearance, useChosen } from "#/appearance/appearance.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { sceneOf } from "#/components/view/pictured.ts";
import type { Moment, Scene } from "#/components/view/pictured.ts";
import { ChoiceLine, FieldsOf } from "#/components/view/ViewFields.tsx";
import { ViewSettings } from "#/components/view/ViewSettings.tsx";
import { VIEW_WORDS } from "#/components/view/words.ts";
import type { LineIcon } from "#/components/view/words.ts";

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

type Asked = "answers" | "questions" | "answeredQuestions";
interface Field<Of extends Asked> {
  readonly icon: LineIcon;
  /** Where in a turn it is seen. */
  readonly moment: Moment;
  readonly options: ReadonlyArray<{ readonly id: Chosen[Of]; readonly name: string }>;
}
const FIELDS: { readonly [Of in Asked]: Field<Of> } = {
  answers: {
    icon: PencilLineIcon,
    moment: "writing",
    options: [
      { id: "written", name: "By word" },
      { id: "paragraphs", name: "By paragraph" },
      { id: "whole", name: "Whole" },
    ],
  },
  questions: {
    icon: CircleQuestionMarkIcon,
    moment: "asking",
    options: [
      { id: "tabs", name: "One at a time" },
      { id: "list", name: "All at once" },
    ],
  },
  answeredQuestions: {
    icon: MessageSquareCheckIcon,
    moment: "answered",
    options: [
      { id: "message", name: "As your message" },
      { id: "row", name: "As a row" },
    ],
  },
};

interface AskedFieldProps<Of extends Asked> {
  readonly of: Of;
  readonly onScene: (scene: Scene) => void;
}
/** One of them: a line of the fields beside the picture, or a row of its own while somebody searches. */
function AskedField<Of extends Asked>({ of, onScene }: AskedFieldProps<Of>) {
  const { icon, moment, options }: Field<Of> = FIELDS[of];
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
  const { shown, change, problem } = useGeneralSettings();
  const [scene, setScene] = useState(() => sceneOf("done"));
  const isSearched = useIsSearched();
  const asked = (["answers", "questions", "answeredQuestions"] as const).map((of) => (
    <AskedField key={of} of={of} onScene={setScene} />
  ));
  return (
    <>
      <Problem error={problem} />
      <SettingsSection {...PARTS.view} plain>
        <ViewSettings
          says={shown.view ?? {}}
          scene={scene}
          onScene={setScene}
          onSay={(view) => {
            change(withSaid(shown, { view }));
          }}
        >
          {!isSearched && (
            <div data-setting={PARTS.said.id} className="relative">
              <ShownMark id={PARTS.said.id} />
              <FieldsOf title={PARTS.said.title}>{asked}</FieldsOf>
            </div>
          )}
        </ViewSettings>
      </SettingsSection>
      {isSearched && <SettingsSection {...PARTS.said}>{asked}</SettingsSection>}
    </>
  );
}

export const viewPage: OwnPage = {
  name: "view",
  title: "Thread view",
  icon: MessagesSquareIcon,
  words: "conversation messages timeline chat",
  parts: Object.values(PARTS),
  body: View,
};
