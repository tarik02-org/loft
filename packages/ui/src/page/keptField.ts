import type { Answering } from "@loft/utils/answering";
import { answered, unheard } from "@loft/utils/answering";
import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FocusEvent, KeyboardEvent } from "react";

import { showFailure } from "#/base/toasts.tsx";
import { useIsAsked, useUnsaved } from "#/base/unsaved.tsx";

type Field = HTMLInputElement | HTMLTextAreaElement;

interface KeptFieldOptions {
  /** What it is called, for who is asked whether to save it. */
  readonly name: string;
  /** What is kept now. When that changes, by whomever, the field shows it. */
  readonly value: string;
  /**
   * Whether what it tells is kept at once, and so is told only when the person is done: as they press Enter, or leave the
   * field. In a form each value that fits is told as it is typed, as Enter sends the form without leaving the field.
   */
  readonly isKept: boolean;
  /** What it answers with ends once that is kept. If it fails, what was typed stays in the field, and is told again. */
  readonly onTell: (value: string) => Answering | void;
}

/** What a person types into a field, until it is kept. */
export function useKeptField({ name, value, isKept, onTell }: KeptFieldOptions) {
  const [typed, setTyped] = useState<{ readonly text: string; readonly over: string; readonly isTold: boolean }>();
  const [problem, setProblem] = useState<string>();
  /** The one that is typed in, which says whether that fits. */
  const element = useRef<Field>(null);
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);
  // What was typed over another value is over with that: it is not to come back should the value do so.
  if (typed !== undefined && typed.over !== value) {
    setTyped(undefined);
    setProblem(undefined);
  }
  const current = typed?.over === value ? typed : undefined;
  /** Answers whether it is kept. */
  const tell = ({ value: text, validity, validationMessage }: Field): Promise<boolean> => {
    setProblem(validity.valid ? undefined : validationMessage);
    if (!validity.valid || text === value) {
      return Promise.resolve(validity.valid);
    }
    setTyped({ text, over: value, isTold: true });
    const told = onTell(text);
    return (told === undefined ? Promise.resolve() : answered(told)).then(
      () => true,
      (error: unknown) => {
        if (isGone.current) {
          showFailure(`Couldn't save ${name}`, error);
        }
        // Unless somebody has typed on since.
        setTyped((now) => (now === undefined || now.text === text ? { text, over: value, isTold: false } : now));
        return false;
      },
    );
  };
  const isAsked = useIsAsked();
  useUnsaved(isKept && current !== undefined && !current.isTold && current.text !== value, {
    name,
    isUnsaved: () => current !== undefined && !current.isTold && current.text !== value,
    canBeSaved: () => element.current?.validity.valid === true,
    save: () => (element.current === null ? Promise.resolve(false) : tell(element.current)),
    discard: () => {
      setTyped(undefined);
      setProblem(undefined);
    },
  });
  return {
    /** Why what stands there is not taken, in the words of the browser. */
    problem: current === undefined ? undefined : problem,
    field: {
      value: current?.text ?? value,
      onChange: ({ currentTarget }: ChangeEvent<Field>) => {
        element.current = currentTarget;
        setTyped({ text: currentTarget.value, over: value, isTold: false });
        // While somebody types it may be on its way to fit, so why it does not is said once they are done.
        if (currentTarget.validity.valid && !isKept) {
          unheard(tell(currentTarget));
        } else if (currentTarget.validity.valid) {
          setProblem(undefined);
        }
      },
      onBlur: ({ currentTarget }: FocusEvent<Field>) => {
        // It may still be on its way since Enter. And who is asked whether to save it has not said so yet.
        if (current?.isTold !== true && !isAsked()) {
          unheard(tell(currentTarget));
        }
      },
    },
    /** For a field of one line. */
    onKeyDown: ({ key, nativeEvent, currentTarget }: KeyboardEvent<HTMLInputElement>) => {
      if (isKept && key === "Enter" && !nativeEvent.isComposing) {
        unheard(tell(currentTarget));
      }
    },
  };
}
