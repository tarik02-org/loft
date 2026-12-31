import { saysSomething } from "@loft/domain/Request";
import type { Question, Said } from "@loft/domain/Request";
import { useEffect, useRef } from "react";

import type { Along } from "#/answering/useAlong.ts";
import type { Answering } from "#/answering/useAnswering.ts";
import { nextOpen, NOTHING_SAID, questionStep, saidTo, saidWith } from "#/requests/form.ts";
import type { EnteredSaid } from "#/requests/form.ts";

interface QuestionsOptions {
  readonly questions: ReadonlyArray<Question>;
  readonly answering: Pick<Answering, "draft" | "change" | "send">;
  readonly along: Pick<Along, "follow" | "hasFiles" | "isReady" | "saying" | "sent" | "letGo">;
  /** Whether they are all below each other, and not one at a time. */
  readonly isList: boolean;
  /** Under a thumb a tap only chooses, and the button goes on: it lies where a finger may be already. */
  readonly isByThumb: boolean;
  /** Has the person at a question of the list. Whoever chooses by numbers from the message field goes on there. */
  readonly lead: (index: number, staysInMessage: boolean) => void;
  /** Has them write to a question in their own words. */
  readonly toWords: (index: number) => void;
}

/** What a person says to the questions of an agent, which are sent together. */
export function useQuestions({
  questions,
  answering: { draft, change, send },
  along,
  isList,
  isByThumb,
  lead,
  toWords,
}: QuestionsOptions) {
  /** The one that is shown, or in the list the one that the person is at. */
  const at = Math.min(draft.question ?? 0, questions.length - 1);
  const question = questions[at];
  const enteredAt = (index: number): EnteredSaid => draft.said?.[index] ?? NOTHING_SAID;
  const said = questions.map((one, index) => saidTo(one, enteredAt(index)));
  const stepFrom = (from: number) => questionStep({ said, at: from, hasFiles: along.hasFiles, isReady: along.isReady });
  /** What Enter in a field does. */
  const step = stepFrom(at);
  /** What the button does. Who sends the whole list has read it, so it looks from the first one on. */
  const whole = isList ? stepFrom(-1) : step;

  /** Once what was entered is kept: the focus says where the person is, and that is kept too. */
  const led = useRef<"sending" | "choosing">(undefined);
  useEffect(() => {
    if (led.current !== undefined) {
      lead(at, led.current === "choosing");
      led.current = undefined;
    }
  });

  const isSaid = (index: number) => saysSomething(said[index] ?? NOTHING_SAID);
  const enter = (index: number, to: EnteredSaid, goesOn: boolean) => {
    const one = questions[index];
    const all = questions.map((_, other) => (other === index ? to : enteredAt(other)));
    const next =
      goesOn && one !== undefined && saysSomething(saidTo(one, to)) ? (nextOpen(said, index) ?? index) : index;
    led.current = isList && next !== index ? "choosing" : undefined;
    change({ said: all, question: next });
  };
  const choose = (index: number, label: string, goesOn: boolean) => {
    const one = questions[index];
    if (one !== undefined) {
      enter(index, saidWith(one, enteredAt(index), label), goesOn && !one.several);
    }
  };
  const give = (all: ReadonlyArray<Said>) => {
    const sent = all.map(({ words, ...one }) => (words === undefined ? one : { ...one, words: along.saying(words) }));
    send({ _tag: "Said", said: sent }, along.sent, along.letGo);
  };
  /** One of two is an answer, as yes and no are, once it is pressed. */
  const isOnePress =
    !isByThumb && questions.length === 1 && question?.choices.length === 2 && !question.several && along.isReady;
  const go = (by: typeof step, tried: boolean) => {
    switch (by._tag) {
      case "Send":
        give(said);
        break;
      case "Next":
        // Nothing may change where they are at it already.
        if (isList && by.question === at) {
          lead(at, false);
        }
        led.current = isList && by.question !== at ? "sending" : undefined;
        change({ question: by.question, tried });
        break;
      case "Wait":
        break;
    }
  };
  return {
    at,
    question,
    said,
    enteredAt,
    answered: said.filter(saysSomething).length,
    /** Whether it is told of one that it has no answer yet. */
    isMissed: (index: number) => draft.tried && !along.hasFiles && !isSaid(index),
    /** What the button does, in a word, and whether it can by now. */
    going: whole._tag === "Next" && !isList ? "Next" : "Send",
    isWaiting: whole._tag === "Wait",
    /** Whether Enter goes on also from outside of the card. */
    isFilled: whole._tag === "Send" || (whole._tag === "Next" && isSaid(at)),
    goTo: (index: number) => {
      change({ question: index });
    },
    choose: (index: number, label: string) => {
      if (isOnePress && !draft.declining) {
        give([{ chosen: [label] }]);
      } else {
        choose(index, label, !isList && !isByThumb);
      }
    },
    write: (index: number, to: EnteredSaid) => {
      along.follow(
        questions.map((_, other) => enteredAt(other).words),
        questions.map((_, other) => (other === index ? to : enteredAt(other)).words),
      );
      enter(index, to, false);
    },
    /** Chooses what has the number, from 1 on; answers whether something has it. */
    onNumber: (n: number): boolean => {
      const choices = question?.choices ?? [];
      const choice = choices[n - 1];
      if (choice !== undefined) {
        choose(at, choice.label, isList || !isByThumb);
        return true;
      }
      // The number of "Something else", which stands only below choices.
      if (choices.length === 0 || n !== choices.length + 1) {
        return false;
      }
      toWords(at);
      return true;
    },
    onEnter: () => {
      go(step, draft.tried);
    },
    submit: () => {
      go(whole, isList);
    },
    /** Leaves it to the agent. */
    leave: () => {
      send({ _tag: "YouDecide" }, {}, along.letGo);
    },
  };
}
