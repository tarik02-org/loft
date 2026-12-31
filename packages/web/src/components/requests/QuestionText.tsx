import { showHidden } from "@loft/domain/hiddenText";
import type { Question } from "@loft/domain/Request";
import { Collapsible } from "@loft/ui/Collapsible";
import { within } from "@loft/ui/kept";
import type { Toggles } from "@loft/ui/kept";
import { leadOf } from "@loft/ui/lead";
import { Markdown } from "@loft/ui/Markdown";

/** A longer one is no title, and is cut as other long words are. */
const LONGEST_TITLE = 240;

interface QuestionParts {
  /** In Markdown; nothing where the question does not begin with one. Then all of it is the rest. */
  readonly title: string | undefined;
  /** What it is called where there is only room for words. */
  readonly label: string;
  readonly rest: string;
}

/** What is asked, apart from what explains it. */
export function partsOfQuestion({ name, question }: Pick<Question, "name" | "question">): QuestionParts {
  const lead = leadOf(question);
  return lead === undefined || lead.words.length > LONGEST_TITLE
    ? { title: undefined, label: showHidden(name), rest: question }
    : { title: lead.text, label: showHidden(lead.words), rest: lead.rest };
}

/** A line has no blocks of code whose lines could be wrapped. */
const NOTHING_WRAPS: Toggles = { has: () => false, toggle: () => undefined };

export const QuestionTitle = ({ text, className }: { readonly text: string; readonly className?: string }) => (
  <Markdown isLine showsHidden lineBreaks text={text} wraps={NOTHING_WRAPS} className={className} />
);

interface QuestionTextProps {
  readonly text: string;
  readonly open: Toggles;
  /** What it goes by among what is open. */
  readonly name: string;
  readonly className?: string | undefined;
}

export const QuestionText = ({ text, open, name, className }: QuestionTextProps) => (
  <Markdown showsHidden lineBreaks text={text} wraps={within(open, name)} className={className} />
);

/** What is cut says so: a person must not decide by a half they take for all of it. */
export const CutQuestionText = ({ text, open, name, className }: QuestionTextProps) => (
  <Collapsible
    className="select-text"
    folded="6lh"
    expanded={open.has(name)}
    onToggle={() => {
      open.toggle(name);
    }}
  >
    <QuestionText text={text} open={open} name={name} className={className} />
  </Collapsible>
);
