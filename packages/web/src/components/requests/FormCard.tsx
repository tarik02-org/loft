import { useForm } from "@loft/client/answering/useForm";
import { FormFields } from "#/components/requests/FormFields.tsx";
import { RequestFrame } from "#/components/requests/RequestFrame.tsx";
import { useRequest } from "#/components/requests/useRequest.ts";
import type { CardProps } from "#/components/requests/useRequest.ts";
import { Words } from "#/components/requests/Words.tsx";
import type { AskOf } from "@loft/client/requests/requests";

/** Answers in fields. */
export function FormCard({ ask, ...card }: CardProps & { readonly ask: AskOf<"Form"> }) {
  const { fields, from, message } = ask;
  const state = useRequest(card.request);
  const { draft } = state;
  const { at, enter, onNumber, submit } = useForm(ask, state);
  return (
    <RequestFrame
      {...card}
      state={state}
      title={`${from} asks you`}
      offers={[{ label: "Send" }]}
      isFilled={Object.keys(draft.entered).length > 0}
      onNumber={onNumber}
      onSend={submit}
    >
      <Words of={card.request}>{message}</Words>

      <FormFields
        fields={fields}
        entered={draft.entered}
        tried={draft.tried}
        numbered={card.isAsked === true ? at : undefined}
        onChange={enter}
      />
    </RequestFrame>
  );
}
