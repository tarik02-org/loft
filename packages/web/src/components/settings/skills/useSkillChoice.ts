import type { Reason } from "@loft/utils/Reason";
import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import { useRemoveCredential } from "@loft/client/queries/credentials";
import { useChooseSkills } from "@loft/client/queries/skills";
import type { CredentialRef } from "@loft/domain/Credential";
import type { ChooseSkills, SkillOffer, SkillPlace } from "@loft/domain/Skill";
import { showFailure } from "@loft/ui/toasts";
import { useRef, useState } from "react";

export interface Found {
  readonly found: SkillOffer;
  /** Where that is; nowhere for an upload. */
  readonly place?: SkillPlace;
  /** The credential that was entered to look there. It goes again unless something is taken with it. */
  readonly made?: CredentialRef | undefined;
}

type State =
  | { readonly _tag: "Looking" }
  | { readonly _tag: "Reviewing"; readonly offer: Found; readonly error: Reason | null }
  | { readonly _tag: "Choosing"; readonly offer: Found }
  | { readonly _tag: "Closed" };

/** From looking somewhere to having what was chosen there. That goes on when somebody leaves it. */
export function useSkillChoice(onClose: () => void) {
  const removal = useRemoveCredential();
  const choosing = useChooseSkills();
  const start = useStart();
  const [state, setState] = useState<State>({ _tag: "Looking" });
  /** The same for what answers later. */
  const now = useRef(state);
  const go = (next: State) => {
    now.current = next;
    setState(next);
  };
  const forget = ({ made }: Found) => {
    if (made !== undefined) {
      removal.mutate(made, { failed: "Couldn't delete the credential you entered" });
    }
  };
  const leaveFor = (next: State) => {
    const before = now.current;
    go(next);
    if (before._tag === "Reviewing") {
      forget(before.offer);
    }
  };
  return {
    state,
    found: (offer: Found) => {
      if (now.current._tag === "Closed") {
        forget(offer);
      } else {
        go({ _tag: "Reviewing", offer, error: null });
      }
    },
    back: () => {
      leaveFor({ _tag: "Looking" });
    },
    close: () => {
      leaveFor({ _tag: "Closed" });
      onClose();
    },
    choose: (offer: Found, wanted: ChooseSkills) => {
      const started: State = { _tag: "Choosing", offer };
      go(started);
      const chosen = Effect.match(choosing.run(wanted), {
        onSuccess: () => {
          if (wanted.add.length === 0) {
            forget(offer);
          }
          if (now.current === started) {
            onClose();
          }
        },
        onFailure: (error) => {
          if (now.current === started) {
            go({ _tag: "Reviewing", offer, error });
          } else {
            forget(offer);
            showFailure("Couldn't change the skills", error);
          }
        },
      });
      start(chosen);
    },
  };
}
