import type { Attachment } from "@loft/domain/Attachment";
import { showHidden } from "@loft/domain/hiddenText";
import { piecesOf } from "@loft/domain/Mention";
import { saysSomething } from "@loft/domain/Request";
import type { Question, Said } from "@loft/domain/Request";
import { ChoiceMark } from "@loft/ui/ChoiceRows";
import { Disclosure, DisclosurePanel, DisclosureTrigger } from "@loft/ui/disclosure";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { MentionLink } from "@loft/ui/MentionLink";
import { LogRow, RowChevron } from "@loft/ui/LogRow";
import { cn } from "@loft/ui/utils";
import { count } from "@loft/utils/Plural";
import { CheckIcon, CircleQuestionMarkIcon } from "lucide-react";
import { useContext } from "react";

import { HandedOn } from "#/components/cite/HandedOn.tsx";
import { GivenSecrets } from "#/components/composer/MessageSecrets.tsx";
import { useAsksLook } from "#/components/requests/asksLook.ts";
import { CutQuestionText, partsOfQuestion, QuestionText, QuestionTitle } from "#/components/requests/QuestionText.tsx";
import { Files } from "#/components/timeline/Files.tsx";
import { WithAttached } from "#/components/timeline/WithAttached.tsx";
import { TimelineContext } from "#/components/timeline/context.ts";
import type { AskOf, EndingOf } from "@loft/client/requests/requests";
import { useThreadId } from "@loft/client/thread/longParts";
import * as RowId from "@loft/client/timeline/rowId";

interface AnsweredQuestionsProps {
  readonly id: string;
  /** The subagent that asked, if one did. */
  readonly by: string | undefined;
  readonly ask: AskOf<"Questions">;
  readonly answer: EndingOf<"Said">;
}

/** Questions of an agent, with what was said to them. */
export function AnsweredQuestions(props: AnsweredQuestionsProps) {
  return (
    <WithAttached files={props.answer.attachments ?? NO_FILES}>
      {useAsksLook().answeredQuestions === "row" ? <AsRow {...props} /> : <AsMessage {...props} />}
    </WithAttached>
  );
}

const NO_FILES: ReadonlyArray<Attachment> = [];
const NOTHING_SAID: Said = { chosen: [] };
const QUIET = "text-muted-foreground";

/** What somebody wrote, as it was written, with the files that they speak of. */
const Words = ({ text }: { readonly text: string }) =>
  piecesOf(text).map(({ text: piece, mention }, at) =>
    // oxlint-disable-next-line react/no-array-index-key -- The pieces of a text have nothing but their order.
    mention === undefined ? showHidden(piece) : <MentionLink key={at} mention={mention} />,
  );

/** A question may be left without words where files were given. */
const OnlyFiles = () => <p className={QUIET}>Answered with files</p>;

function AsMessage({ id, by, ask: { questions }, answer }: AnsweredQuestionsProps) {
  const threadId = useThreadId();
  const { said, attachments, credentials, access } = answer;
  return (
    <div className="flex flex-col items-end gap-1 pt-3 pb-2">
      <div className="me-1 flex max-w-[80%] flex-wrap justify-end gap-x-2 text-xs text-muted-foreground">
        <h3 className={cn("wrap-anywhere", access === undefined && "sr-only select-none")}>
          {showHidden(`${access ?? "You"} answered`)}
        </h3>
        {by !== undefined && <span className="wrap-anywhere">{showHidden(`Subagent ${by}`)}</span>}
      </div>
      {attachments !== undefined && (
        <div className="max-w-[80%]">
          <Files files={attachments} end />
        </div>
      )}
      {credentials !== undefined && <GivenSecrets threadId={threadId} credentials={credentials} />}
      <ul className="grid max-w-[80%] min-w-0 gap-3.5 rounded-2xl bg-message p-3 text-(length:--font-size-prose) leading-(--leading-prose) text-message-foreground">
        {questions.map((question, index) => (
          <li key={question.name} className="min-w-0">
            <Quoted question={question} name={RowId.question(id, index)} />
            <div className="mt-1">
              <SaidWords said={said[index] ?? NOTHING_SAID} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Quoted({ question, name }: { readonly question: Question; readonly name: string }) {
  const { open } = useContext(TimelineContext);
  const { title, rest } = partsOfQuestion(question);
  const isOpen = open.has(name);
  return (
    <blockquote className="border-s-2 border-foreground/20 ps-3 text-muted-foreground">
      <HandedOn along={question.along} className="mb-2" />
      {title === undefined ? (
        <CutQuestionText text={rest} open={open} name={name} className={QUIET} />
      ) : (
        <>
          <QuestionTitle text={title} className={QUIET} />
          {rest !== "" && (
            <Disclosure
              open={isOpen}
              onOpenChange={() => {
                open.toggle(name);
              }}
            >
              <DisclosurePanel>
                <div className="pt-2">
                  <QuestionText text={rest} open={open} name={name} className={QUIET} />
                </div>
              </DisclosurePanel>
              <DisclosureTrigger className="mt-1 flex items-center gap-1 rounded-sm text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                <FoldChevron isOpen={isOpen} className="size-3 shrink-0" />
                {isOpen ? "Show less" : "Show full question"}
              </DisclosureTrigger>
            </Disclosure>
          )}
        </>
      )}
    </blockquote>
  );
}

function SaidWords({ said }: { readonly said: Said }) {
  const { chosen, words = "" } = said;
  return saysSomething(said) ? (
    <>
      {chosen.map((label) => (
        <p key={label} className="flex items-start gap-1.5">
          <span className="flex h-lh shrink-0 items-center">
            <CheckIcon role="img" aria-label="Chosen" className="size-4 text-primary" />
          </span>
          <span data-find="" className="min-w-0 wrap-anywhere">
            {showHidden(label)}
          </span>
        </p>
      ))}
      {words.trim() !== "" && (
        <p data-find="" className="wrap-anywhere whitespace-pre-wrap">
          <Words text={words} />
        </p>
      )}
    </>
  ) : (
    <OnlyFiles />
  );
}

function AsRow({ id, by, ask: { questions }, answer }: AnsweredQuestionsProps) {
  const { open } = useContext(TimelineContext);
  const threadId = useThreadId();
  const { said, attachments, credentials, access } = answer;
  const isOpen = open.has(id);
  const what = questions.length === 1 ? "a question" : count(questions.length, "question");
  const did = access === undefined ? `Answered ${what}` : `${access} answered ${what}`;
  return (
    <>
      <LogRow
        expanded={isOpen}
        onPress={() => {
          open.toggle(id);
        }}
        icon={<CircleQuestionMarkIcon aria-hidden className="size-4 text-icon-muted" />}
        label={<span className="block truncate">{showHidden(by === undefined ? did : `${did} · ${by}`)}</span>}
        trailing={<RowChevron isOpen={isOpen} />}
      />
      <div className="ms-8 grid gap-2 pt-0.5 pb-1">
        <dl className="grid gap-2 text-(length:--font-size-prose) leading-(--leading-prose)">
          {questions.map((question, index) => {
            const one = said[index] ?? NOTHING_SAID;
            return (
              <div key={question.name} className="min-w-0">
                <dt className="text-xs wrap-anywhere text-muted-foreground">{showHidden(question.name)}</dt>
                <dd>
                  {saysSomething(one) ? (
                    <p data-find="" className="wrap-anywhere whitespace-pre-wrap">
                      {one.chosen.length > 0 &&
                        showHidden(`${one.chosen.join(", ")}${one.words === undefined ? "" : " · "}`)}
                      <Words text={one.words ?? ""} />
                    </p>
                  ) : (
                    <OnlyFiles />
                  )}
                  <Fold open={isOpen}>
                    <div className="grid gap-2 border-s-2 border-foreground/20 ps-3 my-1.5">
                      <HandedOn along={question.along} />
                      <QuestionText
                        text={question.question}
                        open={open}
                        name={RowId.question(id, index)}
                        className={QUIET}
                      />
                      <Offered question={question} chosen={one.chosen} />
                    </div>
                  </Fold>
                </dd>
              </div>
            );
          })}
        </dl>
        {attachments !== undefined && <Files files={attachments} />}
        {credentials !== undefined && (
          <GivenSecrets threadId={threadId} credentials={credentials} className="justify-start" />
        )}
      </div>
    </>
  );
}

/** What could be chosen, and what was. */
const Offered = ({ question: { choices }, chosen }: { readonly question: Question } & Pick<Said, "chosen">) =>
  choices.length > 0 && (
    <ul aria-label="Choices" className="grid gap-1 text-sm leading-5">
      {choices.map(({ label }) => {
        const isChosen = chosen.includes(label);
        return (
          <li key={label} className={cn("flex min-w-0 items-start gap-1.5", !isChosen && QUIET)}>
            <ChoiceMark n={undefined} isChosen={isChosen} />
            <span className="min-w-0 wrap-anywhere">
              {showHidden(label)}
              {isChosen && <span className="sr-only"> (chosen)</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
