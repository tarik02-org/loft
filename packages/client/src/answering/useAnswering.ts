import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import type { CredentialRef } from "@loft/domain/Credential";
import type { SentCredential } from "@loft/domain/MessageCredential";
import type { Answer, LeaveAnswer, Request } from "@loft/domain/Request";
import { useDraft } from "@loft/plugin/client/view";
import { useContext, useState } from "react";

import type { LongerState } from "#/answering/useLonger.ts";
import { useIsUnsure } from "#/connection/connection.ts";
import { useAnswer } from "#/queries/requests.ts";
import type { GivenAnswer } from "#/queries/requests.ts";
import { Draft, NOTHING_DONE } from "#/requests/form.ts";
import { SightContext } from "#/requests/inSight.ts";

/** By what the files and secrets are kept that go with an answer. */
export const filesOf = (id: Request["id"]): string => `answer ${id}`;

/** What a person has done with a request, and how it is sent. */
export function useAnswering({ id }: Request) {
  // Its card is in the tab of a subagent too.
  const name = `request ${id}`;
  const [kept, keep] = useDraft(name, Draft);
  /** The card stays until the thread has the answer, and shows meanwhile what was sent. */
  const [sent, setSent] = useState<{ readonly id: Request["id"]; readonly draft: Draft }>();
  const draft = kept ?? (sent?.id === id ? sent.draft : NOTHING_DONE);
  const answer = useAnswer(id);
  const start = useStart();
  // It may be answered elsewhere since this device had it, or be about what is not in sight yet. The server mostly says so
  // before anybody could press.
  const isUnsure = [useIsUnsure(), useContext(SightContext).isKept].some(Boolean);
  const change = (changes: Partial<Draft>) => {
    keep({ ...draft, ...changes });
  };
  /** What goes with it has no value in the draft either, as with `give`. */
  const send = (given: Answer, along: Omit<GivenAnswer, "answer"> = {}, onSent?: () => void) => {
    // What a person was at before stays in sight while they decline, and is no answer any more.
    if (answer.isPending || isUnsure || (draft.declining && given._tag !== "Declined")) {
      return;
    }
    // Not a callback of the mutation, which is not called when the card is gone by then.
    start(
      answer.run({ answer: given, ...along }).pipe(
        Effect.map(() => {
          onSent?.();
          setSent({ id, draft });
          keep(undefined);
        }),
        // Why not is in `problem`.
        Effect.ignore,
      ),
    );
  };

  const sendLeave = (given: LeaveAnswer, longer: LongerState | undefined, onSent?: () => void) => {
    if (longer?.isBlocked) {
      return;
    }
    const said = longer?.take();
    send(
      said === undefined ? given : { ...given, longer: said },
      longer?.level === undefined ? {} : { level: longer.level },
      onSent,
    );
  };

  return {
    name,
    draft,
    change,
    send,
    sendLeave,
    /** With what the agent gets. Its value is in what goes to the server, and must not be in the draft. */
    give: (credential: SentCredential, ref: CredentialRef) =>
      isUnsure
        ? Effect.void
        : Effect.map(answer.run({ answer: { _tag: "Given", ref }, credentials: [credential] }), () => {
            keep(undefined);
          }),
    /** Asks what the agent should do instead. */
    decline: () => {
      change({ declining: true, chosen: null, longer: null });
    },
    /** Declines nothing after all. */
    goBack: () => {
      change({ declining: false, longer: null });
    },
    sendDeclined: (longer: LongerState | undefined, onSent?: () => void) => {
      const note = draft.note.trim();
      sendLeave({ _tag: "Declined", ...(note === "" ? {} : { note }) }, longer, onSent);
    },
    isPending: answer.isPending,
    /** Whether it may be answered already, for all that is known here. Nothing is sent then. */
    isUnsure,
    problem: answer.error?.message,
  };
}
export type Answering = ReturnType<typeof useAnswering>;
