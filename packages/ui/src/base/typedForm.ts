import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { useUnsaved } from "#/base/unsaved.tsx";

/** What a person looks for something with, and by what they show who they are. Nobody has to save that. */
const PASSING = "[type=search], [autocomplete=current-password], [type=submit], [type=button]";

/** What is in all fields of a form, to be compared. */
const filledIn = (form: HTMLFormElement): string =>
  JSON.stringify(
    [...form.elements].flatMap((field): ReadonlyArray<boolean | number | string> => {
      if (field.matches(PASSING)) {
        return [];
      }
      if (field instanceof HTMLInputElement) {
        return field.type === "checkbox" || field.type === "radio"
          ? [field.checked]
          : field.type === "file"
            ? [field.files?.length ?? 0]
            : [field.value];
      }
      return field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement ? [field.value] : [];
    }),
  );

interface TypedFormOptions {
  readonly name: string;
  /** Whether it is there for the person, and not on its way out, sent, or kept as a draft. */
  readonly isOpen: () => boolean;
  /** Sends it. Answers whether that did. */
  readonly save: () => Promise<boolean>;
}

/**
 * Has a person asked before they leave a form in which they have typed. What was typed and taken away again is nothing.
 * Its answer is for `onInput` of the form.
 */
export function useTypedForm(form: RefObject<HTMLFormElement | null>, { name, isOpen, save }: TypedFormOptions) {
  /** As it was before the first word: fields may come and get their values until then. */
  const before = useRef<string>(undefined);
  const hasBegun = useRef(false);
  const [isTyped, setIsTyped] = useState(false);
  useEffect(() => {
    if (!hasBegun.current && form.current !== null) {
      before.current = filledIn(form.current);
    }
  });
  const isOther = () => form.current !== null && filledIn(form.current) !== before.current;
  useUnsaved(isTyped, {
    name,
    isUnsaved: () => isOpen() && isOther(),
    canBeSaved: () => form.current?.checkValidity() === true,
    save,
    discard: () => {
      setIsTyped(false);
    },
  });
  return (): void => {
    hasBegun.current = true;
    setIsTyped(isOther());
  };
}
