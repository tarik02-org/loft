import * as Effect from "effect/Effect";
import { closeSignIn, openSignIn } from "@loft/client/connection/signingIn";
import { hostOf } from "@loft/plugin/kit/AppFields";
import { BesideFields, useSignInBeside } from "@loft/plugin/kit/SignInBeside";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { answerOf } from "@loft/utils/answering";
import { useNavigate } from "@tanstack/react-router";
import { useStore } from "zustand";

/** While a person signs in on a page beside the app that no form is open for, such as from a card of a conversation. */
export function SignInBeside() {
  const { now } = useStore(openSignIn);
  const { finish } = useSignInBeside();
  const navigate = useNavigate();
  return (
    <DialogPresence>
      {now === undefined ? undefined : (
        <FormDialog
          title={`Sign in at ${hostOf(now.page)}`}
          action="Continue"
          onClose={closeSignIn}
          onSubmit={(form) =>
            Effect.flatMap(
              answerOf(() => finish(now, form)),
              (connection) =>
                // As a browser comes back that was led away.
                Effect.promise(() =>
                  navigate({
                    to: ".",
                    search: (search) => ({ ...search, signedIn: "done" as const, connection: connection?.ref }),
                  }),
                ),
            )
          }
        >
          <BesideFields {...now} />
        </FormDialog>
      )}
    </DialogPresence>
  );
}
