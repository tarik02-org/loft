import { useQuestions } from "@loft/client/answering/useQuestions";
import { showHidden } from "@loft/domain/hiddenText";
import { withoutNamed } from "@loft/client/message/attached";
import { useViewSet } from "@loft/plugin/client/view";
import { Button } from "@loft/ui/button";
import { useNow } from "@loft/ui/useNow";
import { useContext, useEffect, useId, useRef } from "react";

import { HandedOn } from "#/components/cite/HandedOn.tsx";
import { useAsksLook } from "#/components/requests/asksLook.ts";
import { QuestionFields } from "#/components/requests/QuestionFields.tsx";
import { QuestionTabs } from "#/components/requests/QuestionTabs.tsx";
import { CutQuestionText, partsOfQuestion, QuestionTitle } from "#/components/requests/QuestionText.tsx";
import { RequestFrame } from "#/components/requests/RequestFrame.tsx";
import { ThumbContext } from "#/components/requests/ThumbContext.ts";
import { useAnswerAttachments } from "#/components/requests/useAnswerAttachments.tsx";
import { useRequest } from "#/components/requests/useRequest.ts";
import type { CardProps } from "#/components/requests/useRequest.ts";
import type { AskOf } from "@loft/client/requests/requests";
import * as RowId from "@loft/client/timeline/rowId";
import { wakeTime } from "@loft/utils/wallClock";

/** What an agent itself wants to know: one question at a time or all below each other, and all of them sent together. */
export function QuestionsCard({ ask, ...card }: CardProps & { readonly ask: AskOf<"Questions"> }) {
  const { request, isAsked = false } = card;
  const { questions, isAwaited } = ask;
  const state = useRequest(request);
  const look = useAsksLook();
  const isList = questions.length > 1 && (ask.layout ?? look.questions) === "list";
  const isByThumb = useContext(ThumbContext);
  /** Where there are no keys, all choices have their circles. */
  const hasNumbers = isAsked && !isByThumb;
  const along = useAnswerAttachments(request, (names) => {
    state.change({
      said: (state.draft.said ?? []).map((one) => Object.assign({}, one, { words: withoutNamed(one.words, names) })),
    });
  });
  const open = useViewSet("requests");
  const id = useId();
  const partOf = (index: number) => `${id} question ${index}`;
  const fieldOf = (index: number) => `${id} field ${index}`;

  /** Has the person at a question of the list, as they are led there. */
  const lead = (index: number, staysInMessage: boolean) => {
    const part = document.getElementById(partOf(index));
    const focused = document.activeElement;
    const isInMessage =
      focused instanceof HTMLElement && focused.isContentEditable && part?.closest("form")?.contains(focused) !== true;
    if (!staysInMessage || !isInMessage) {
      const field = questions[index]?.choices.length === 0 ? document.getElementById(fieldOf(index)) : null;
      (field ?? part)?.focus({ preventScroll: true });
    }
    part?.scrollIntoView({ block: "nearest" });
  };
  const said = useQuestions({
    questions,
    answering: state,
    along,
    isList,
    isByThumb,
    lead,
    toWords: (index) => {
      document.getElementById(fieldOf(index))?.focus();
    },
  });
  const { at, question, going, isWaiting } = said;
  /** The question whose field one left with Enter, to write on in that of the next one. */
  const leftWriting = useRef<number>(undefined);
  useEffect(() => {
    if (leftWriting.current !== undefined && leftWriting.current !== at) {
      leftWriting.current = undefined;
      if (!isList && question?.choices.length === 0) {
        document.getElementById(fieldOf(at))?.focus();
      }
    }
  });
  if (question === undefined) {
    return null;
  }

  const parts = questions.map(partsOfQuestion);
  const titleOf = (index: number) => {
    const { title, label = "" } = parts[index] ?? {};
    return title === undefined ? label : <QuestionTitle text={title} />;
  };
  const restOf = (index: number) => {
    const { rest = "" } = parts[index] ?? {};
    const name = RowId.question(request.id, index);
    return rest !== "" && <CutQuestionText key={name} text={rest} open={open} name={name} />;
  };
  const hasBack = isByThumb && !isList && at > 0;
  return (
    <RequestFrame
      {...card}
      state={state}
      isQuiet={!isAwaited}
      above={
        !isList && (
          <>
            {questions.length > 1 && <QuestionTabs questions={questions} said={said.said} at={at} onGo={said.goTo} />}
            <HandedOn along={question.along} className="max-h-60 shrink-0 overflow-y-auto" />
          </>
        )
      }
      title={isList ? `${said.answered} of ${questions.length} answered` : titleOf(at)}
      beside={
        hasBack && (
          <>
            <Button
              // Without a key it would become the button that goes on, while it is still pressed.
              key="back"
              variant="outline"
              className="grow-0! basis-1/3"
              onClick={() => {
                said.goTo(at - 1);
              }}
            >
              Back
            </Button>
            <Button type="submit" disabled={state.isPending || isWaiting}>
              {going}
            </Button>
          </>
        )
      }
      offers={[
        ...(hasBack ? [] : [{ label: going, isDisabled: isWaiting }]),
        { label: "You decide", press: said.leave },
      ]}
      isFilled={said.isFilled}
      onNumber={said.onNumber}
      onSend={said.submit}
      letGo={along.letGo}
      {...along.taking}
      behind={along.button}
    >
      {!isList && restOf(at)}
      {isList ? (
        questions.map((one, index) => (
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the focus is in what is in it
          <div
            key={one.name}
            id={partOf(index)}
            role="group"
            aria-labelledby={`${partOf(index)} title`}
            tabIndex={-1}
            className="grid scroll-my-1 gap-2 outline-none not-first:mt-3"
            onFocus={() => {
              if (index !== at) {
                said.goTo(index);
              }
            }}
          >
            <HandedOn along={one.along} />
            <div className="flex items-baseline gap-3">
              <h4 id={`${partOf(index)} title`} className="min-w-0 flex-1 font-medium wrap-anywhere">
                {titleOf(index)}
              </h4>
              {said.isMissed(index) && <span className="shrink-0 text-xs text-error-foreground">Not answered</span>}
            </div>
            {restOf(index)}
            <QuestionFields
              question={one}
              label={parts[index]?.label ?? one.name}
              entered={said.enteredAt(index)}
              fieldId={fieldOf(index)}
              isNumbered={hasNumbers && index === at}
              along={along}
              onChoose={(label) => {
                said.choose(index, label);
              }}
              onWrite={(to) => {
                said.write(index, to);
              }}
              onEnter={said.onEnter}
            />
          </div>
        ))
      ) : (
        <QuestionFields
          question={question}
          label={parts[at]?.label ?? question.name}
          entered={said.enteredAt(at)}
          fieldId={fieldOf(at)}
          isNumbered={hasNumbers}
          along={along}
          onChoose={(label) => {
            said.choose(at, label);
          }}
          onWrite={(to) => {
            said.write(at, to);
          }}
          onEnter={() => {
            leftWriting.current = at;
            said.onEnter();
          }}
        />
      )}
      {along.shown}
      <Otherwise ask={ask} />
    </RequestFrame>
  );
}

/** What becomes of it without an answer. */
function Otherwise({ ask: { otherwise, until } }: { readonly ask: AskOf<"Questions"> }) {
  const now = useNow();
  if (otherwise === undefined && until === undefined) {
    return null;
  }
  return (
    <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">
      {[
        ...(otherwise === undefined ? [] : [`If you don't answer: ${showHidden(otherwise)}`]),
        ...(until === undefined ? [] : [`Until ${wakeTime(until, now)}`]),
      ].join(" · ")}
    </p>
  );
}
