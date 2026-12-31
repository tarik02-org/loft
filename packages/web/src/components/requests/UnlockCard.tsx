import { useUnlockPlace } from "@loft/client/queries/credentials";
import type { AskOf } from "@loft/client/requests/requests";
import type { UnlockAsk } from "@loft/domain/Request";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { FieldGroup } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import { Select } from "@loft/ui/select";
import * as Redacted from "effect/Redacted";
import { useRef, useState } from "react";

import { RequestFrame } from "#/components/requests/RequestFrame.tsx";
import { useRequest } from "#/components/requests/useRequest.ts";
import type { CardProps } from "#/components/requests/useRequest.ts";

interface UnlockCardProps extends CardProps {
  readonly ask: AskOf<"Visit">;
  readonly unlock: UnlockAsk;
}

/** A place for passwords that an agent needs, and that only a person can open. The server says when the agent goes on. */
export function UnlockCard({ ask: _ask, unlock, ...card }: UnlockCardProps) {
  const { place, title, account, wanted, choices, usual } = unlock;
  const state = useRequest(card.request);
  const open = useUnlockPlace();
  const [choice, setChoice] = useState(usual);
  const button = useRef<HTMLButtonElement>(null);
  const hint = choices.find(({ id }) => id === choice)?.hint;
  const press = () => {
    const form = button.current?.form;
    if (form === null || form === undefined || !form.reportValidity()) {
      return;
    }
    const password = new FormData(form).get("place-password");
    open.mutate(
      { place, password: Redacted.make(typeof password === "string" ? password : ""), choice },
      { failed: SHOWN_HERE },
    );
  };
  const isPending = state.isPending || open.isPending;
  return (
    <RequestFrame
      {...card}
      state={{ ...state, isPending, problem: open.error?.message ?? state.problem }}
      title={`Unlock ${title} to continue?`}
      offers={[]}
      // Whatever is pressed outside of the field must not try a password.
      onNumber={() => false}
      onSend={press}
      beside={
        <Button ref={button} type="button" size="sm" isBusy={isPending} onClick={press}>
          Unlock
        </Button>
      }
    >
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Account</dt>
        <dd className="wrap-anywhere">{account}</dd>
        <dt className="text-muted-foreground">Needed</dt>
        <dd className="wrap-anywhere">{wanted}</dd>
      </dl>
      <FieldGroup label="Master password">
        <Input aria-label="Master password" name="place-password" type="password" autoComplete="off" required />
      </FieldGroup>
      <FieldGroup label="Keep unlocked for" {...(hint === undefined ? {} : { hint })}>
        <Select
          aria-label="Keep unlocked for"
          value={choice}
          options={choices.map((one): [string, string] => [one.id, one.title])}
          onChange={setChoice}
        />
      </FieldGroup>
    </RequestFrame>
  );
}
