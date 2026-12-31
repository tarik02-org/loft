import type { Answering } from "#/answering/useAnswering.ts";
import { choosing, chosenIn, enteredAtFirst, filled } from "#/requests/form.ts";
import type { Entered } from "#/requests/form.ts";
import type { AskOf } from "#/requests/requests.ts";

/** Answers in fields. */
export function useForm(
  { fields }: AskOf<"Form">,
  { draft, change, send }: Pick<Answering, "draft" | "change" | "send">,
) {
  "use memo";
  /** The field that numbers choose in. */
  const at = choosing(fields, draft);
  const enter = (name: string, value: Entered) => {
    change({ entered: { ...draft.entered, [name]: value }, at: name });
  };
  return {
    at: at?.name,
    enter,
    /** Chooses what has the number, from 1 on; answers whether something has it. */
    onNumber: (n: number): boolean => {
      const option = at?.type.options[n - 1];
      if (at === undefined || option === undefined) {
        return false;
      }
      enter(at.name, chosenIn(at, draft.entered[at.name] ?? enteredAtFirst(at), option.value));
      return true;
    },
    submit: () => {
      const { values, problems } = filled(fields, draft.entered);
      if (problems.size > 0) {
        change({ tried: true });
      } else {
        send({ _tag: "Filled", values });
      }
    },
  };
}
