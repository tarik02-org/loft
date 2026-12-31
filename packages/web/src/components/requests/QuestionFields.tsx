import { saidInWords } from "@loft/client/requests/form";
import type { EnteredSaid } from "@loft/client/requests/form";
import { shownSecret } from "@loft/client/message/messageSecrets";
import { evidentSecretIn } from "@loft/domain/evidentSecret";
import type { Question } from "@loft/domain/Request";
import { ChoiceMark, choiceRow, ChoiceRows } from "@loft/ui/ChoiceRows";
import { cn } from "@loft/ui/utils";

import { PastedSecret } from "#/components/composer/MessageSecrets.tsx";
import { WordsField } from "#/components/requests/WordsField.tsx";
import type { AnswerAttachments } from "#/components/requests/useAnswerAttachments.tsx";

interface QuestionFieldsProps {
  readonly question: Question;
  /** What is asked, in words alone. */
  readonly label: string;
  readonly entered: EnteredSaid;
  /** Of the field for words. */
  readonly fieldId: string;
  /** Whether numbers choose among its choices. */
  readonly isNumbered: boolean;
  readonly along: AnswerAttachments;
  readonly onChoose: (label: string) => void;
  readonly onWrite: (to: EnteredSaid) => void;
  /** Enter in the field, where a line begins with Shift or on the screen's keyboard. */
  readonly onEnter: () => void;
}

/** What one question is answered with: its choices, and words for something else, or words alone. */
export function QuestionFields({
  question,
  label: asked,
  entered,
  fieldId,
  isNumbered,
  along,
  onChoose,
  onWrite,
  onEnter,
}: QuestionFieldsProps) {
  const { choices, several } = question;
  const pasted = evidentSecretIn(entered.words);
  const isInWords = entered.isInWords && entered.words.trim() !== "";
  const writing = (
    <WordsField
      // Or undoing would bring back what was said to another question.
      key={fieldId}
      id={fieldId}
      isAlone={choices.length === 0}
      label={choices.length === 0 ? asked : "Something else"}
      placeholder={choices.length === 0 ? "Answer" : "Something else"}
      value={entered.words}
      along={along}
      onChange={(words) => {
        onWrite(saidInWords(question, entered, words));
      }}
      onEnter={onEnter}
    />
  );
  return (
    <>
      {choices.length === 0 ? (
        writing
      ) : (
        <ChoiceRows
          label={asked}
          options={choices.map(({ label, means, isPreferred = false }) => ({
            id: label,
            label,
            says: means,
            isPreferred,
          }))}
          several={several}
          selected={entered.chosen}
          isNumbered={isNumbered}
          onChoose={(chosen) => {
            // A file that comes now is not to take the place of what was chosen.
            along.noteField(undefined);
            onChoose(chosen);
          }}
        >
          <div
            role="presentation"
            className={cn(choiceRow(isInWords), "cursor-text has-focus-visible:ring-2 has-focus-visible:ring-ring")}
            onClick={() => {
              document.getElementById(fieldId)?.focus();
            }}
          >
            <ChoiceMark n={isNumbered ? choices.length + 1 : undefined} isChosen={isInWords} />
            <span className="min-w-0 flex-1">{writing}</span>
          </div>
        </ChoiceRows>
      )}
      {pasted !== undefined && (
        // Room for what can be pressed around its button, or that would scroll.
        <div className="pb-1 *:mt-0">
          <PastedSecret
            {...pasted}
            zoneId={along.zoneId}
            projectId={along.projectId}
            secrets={along.secrets}
            onGive={(secret) => {
              const words = entered.words.replaceAll(pasted.value, shownSecret(secret).ref);
              onWrite(saidInWords(question, entered, words));
              along.give(secret);
            }}
          />
        </div>
      )}
    </>
  );
}
