import type { Chosen } from "@loft/domain/Theme";
import { CircleQuestionMarkIcon, MessageSquareCheckIcon, PencilLineIcon } from "lucide-react";

import { appearance, useChosen } from "#/appearance/appearance.ts";
import type { Moment } from "#/components/view/pictured.ts";
import { ChoiceLine, FieldsOf } from "#/components/view/ViewFields.tsx";
import type { LineIcon } from "#/components/view/words.ts";

export type Asked = "answers" | "questions" | "answeredQuestions";
export interface AskedFieldSpec<Of extends Asked> {
  readonly title: string;
  readonly icon: LineIcon;
  /** Where in a turn it is seen. */
  readonly moment: Moment;
  readonly options: ReadonlyArray<{ readonly id: Chosen[Of]; readonly name: string }>;
}

export const ASKED_ORDER: ReadonlyArray<Asked> = ["answers", "questions", "answeredQuestions"];
export const ASKED_FIELDS: { readonly [Of in Asked]: AskedFieldSpec<Of> } = {
  answers: {
    title: "Answers",
    icon: PencilLineIcon,
    moment: "writing",
    options: [
      { id: "written", name: "By word" },
      { id: "paragraphs", name: "By paragraph" },
      { id: "whole", name: "Whole" },
    ],
  },
  questions: {
    title: "Questions",
    icon: CircleQuestionMarkIcon,
    moment: "asking",
    options: [
      { id: "tabs", name: "One at a time" },
      { id: "list", name: "All at once" },
    ],
  },
  answeredQuestions: {
    title: "Answered questions",
    icon: MessageSquareCheckIcon,
    moment: "answered",
    options: [
      { id: "message", name: "As your message" },
      { id: "row", name: "As a row" },
    ],
  },
};

/** Answers, questions and answered questions, as a section in the view card beside a thread. */
export function AskedFields() {
  const chosen = useChosen();
  return (
    <FieldsOf title="Answers and questions">
      <ChoiceLine
        name={ASKED_FIELDS.answers.title}
        icon={ASKED_FIELDS.answers.icon}
        options={ASKED_FIELDS.answers.options}
        value={chosen.answers}
        onChange={(answers) => {
          appearance.choose({ answers });
        }}
      />
      <ChoiceLine
        name={ASKED_FIELDS.questions.title}
        icon={ASKED_FIELDS.questions.icon}
        options={ASKED_FIELDS.questions.options}
        value={chosen.questions}
        onChange={(questions) => {
          appearance.choose({ questions });
        }}
      />
      <ChoiceLine
        name={ASKED_FIELDS.answeredQuestions.title}
        icon={ASKED_FIELDS.answeredQuestions.icon}
        options={ASKED_FIELDS.answeredQuestions.options}
        value={chosen.answeredQuestions}
        onChange={(answeredQuestions) => {
          appearance.choose({ answeredQuestions });
        }}
      />
    </FieldsOf>
  );
}
