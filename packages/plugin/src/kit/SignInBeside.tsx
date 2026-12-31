import type { Connection, SignInEnd } from "@loft/domain/Connection";
import type { OpenSignIn } from "@loft/domain/wayBack";
import type { Reason } from "@loft/utils/Reason";
import { Field, text } from "@loft/ui/fields";
import * as Effect from "effect/Effect";
import { useEffect, useRef, useState } from "react";

import { NotDone } from "../client/NotDone.ts";
import { useCredentialsKit } from "../host/credentialsKit.ts";
import { hostOf } from "./AppFields.tsx";

/** How a sign-in on a page went, where `who` is the connection that it was for. */
export const ENDS: Readonly<Record<SignInEnd, (who: string) => string>> = {
  done: (who) => `Signed in as ${who}`,
  denied: () => "Access was declined at the service. Nothing has changed.",
  client: () => "The service didn't accept the OAuth app. Check its client secret under Keychain, then sign in again.",
  other: (who) =>
    `You signed in with a different account than ${who}, so nothing has changed. Sign out at the service first, or add the other account separately.`,
  failed: () => "Couldn't sign in. Try again, or check the log of Loft's server.",
  unknown: () => "This sign-in has expired or was started in another browser. Start again.",
};

/** What a form has while a person signs in on a page beside the app: where that is, and how to go on. */
export function BesideFields({ page, leadsBack }: OpenSignIn) {
  const { onSignInBack } = useCredentialsKit();
  const field = useRef<HTMLInputElement>(null);
  useEffect(
    () =>
      // As if they had pasted it.
      onSignInBack((address) => {
        if (field.current !== null) {
          field.current.value = address;
          field.current.form?.requestSubmit();
        }
      }),
    [onSignInBack],
  );
  return (
    <>
      <p role="status">
        {leadsBack
          ? `${hostOf(page)} is open in your browser, and brings you back here when you are done.`
          : `Sign in at ${hostOf(page)}. Then copy the address your browser ends up at, even if the page doesn't load.`}
      </p>
      <a
        href={page}
        target="_blank"
        rel="noopener noreferrer"
        className="justify-self-start text-primary underline-offset-4 hover:underline"
      >
        {leadsBack ? "Open the page again" : "Open the page"}
      </a>
      <Field
        ref={field}
        label="Address you ended up at"
        name="address"
        required
        autoComplete="off"
        {...(leadsBack ? { hint: "Only if your browser doesn't bring you back here." } : {})}
      />
    </>
  );
}

/** For a form that signs in: it stays open while the page is, and shows this in the place of its own fields. */
export function useSignInBeside() {
  const { finishSignIn } = useCredentialsKit();
  const [now, setNow] = useState<OpenSignIn>();
  return {
    /** Nothing while no page is open. */
    now,
    fields: now && <BesideFields {...now} />,
    action: "Continue",
    begin: setNow,
    /** Takes the way back that is in the form, and answers with the connection there is by it. */
    finish: ({ kind }: OpenSignIn, form: FormData): Effect.Effect<Connection | null, Reason> =>
      Effect.flatMap(finishSignIn(kind, text(form, "address")), ({ end, connection }) => {
        if (end === "done") {
          return Effect.succeed(connection);
        }
        // Its page is good for nothing more: one has to begin again.
        setNow(undefined);
        return Effect.fail(new NotDone({ message: ENDS[end]("the account") }));
      }),
  };
}
