import { useRuntime } from "@loft/plugin/host/runtime";
import { useFork } from "@loft/plugin/client/effects";
import { PASSWORD_LENGTH } from "@loft/domain/Auth";
import type { Query } from "@tanstack/react-query";
import { FingerprintIcon } from "lucide-react";
import * as Effect from "effect/Effect";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { useAuthStatus, usePasskeySignIn, useSetUp, useSignIn } from "@loft/client/auth/entering";
import { hasPasskeys } from "#/connection/passkeys.ts";
import { authQuery, queryClient } from "@loft/client/connection/client";
import { Connecting } from "#/components/frame/Connecting.tsx";
import { useRoom } from "#/components/phone/room.ts";
import { host } from "#/host/here.ts";
import { bringApp } from "#/start/bringApp.ts";
import { endPlan } from "#/start/endPlan.ts";
import { forgetPlans, isKnownHere, keepKnown } from "#/start/plan.ts";
import { isLineGood } from "#/connection/line.ts";
import { startWorker } from "#/connection/worker.ts";
import { forgetLast } from "@loft/client/connection/lastRead";
import { Field } from "@loft/ui/fields";
import { idle } from "@loft/ui/later";
import { Button } from "@loft/ui/button";
import { useIsPhone } from "@loft/ui/useIsPhone";

const SETUP = "#setup=";
const setupSecret = () =>
  window.location.hash.startsWith(SETUP) ? window.location.hash.slice(SETUP.length) : undefined;

/** The app for who is signed in, and for others the way in. Nothing of the app is asked for before. */
export function SignInGate({ children }: { readonly children: ReactNode }) {
  const { data: status, failureCount } = useAuthStatus();
  const [secret, setSecret] = useState(setupSecret);
  const inside = status?.state === "signedIn";
  // Not `useStart`: the app is inside of this, and with it whoever tells the person of something.
  const runtime = useRuntime();
  useEffect(() => {
    // The link may be opened in a tab that has the app already.
    const look = () => {
      setSecret(setupSecret());
    };
    window.addEventListener("hashchange", look);
    return () => {
      window.removeEventListener("hashchange", look);
    };
  }, []);
  useEffect(() => {
    if (status !== undefined && !inside) {
      // The app is gone by now, and what it knew goes too.
      const others = { predicate: ({ queryKey }: Query) => queryKey[0] !== authQuery.queryKey[0] };
      void queryClient.cancelQueries(others);
      queryClient.removeQueries(others);
      runtime.runFork(forgetLast);
      forgetPlans();
      host.showUnread(0);
    }
  }, [status, inside, runtime]);

  useEffect(() => {
    if (!inside) {
      return;
    }
    if (!isKnownHere()) {
      // The outline is that of the way in.
      endPlan();
      keepKnown();
    }
    if (host.needsWorker) {
      runtime.runFork(startWorker);
    }
  }, [inside, runtime]);
  useFork(
    // While somebody signs in.
    () => (status === undefined || inside || !isLineGood() ? undefined : Effect.andThen(idle, Effect.sync(bringApp))),
    [status, inside],
  );

  if (status === undefined) {
    return <Connecting hasFailed={failureCount > 0} />;
  }
  if (secret !== undefined) {
    return (
      <SetUpPage
        secret={secret}
        onDone={() => {
          window.history.replaceState(null, "", window.location.pathname + window.location.search);
          setSecret(undefined);
        }}
      />
    );
  }
  if (status.state !== "signedIn" && host.signInHere !== undefined) {
    return (
      <Page title="You're signed out">
        <Button onClick={host.signInHere}>Sign in</Button>
      </Page>
    );
  }
  switch (status.state) {
    case "signedIn":
      return children;
    case "signedOut":
      return <SignInPage passkeys={status.passkeys && hasPasskeys} />;
    case "new":
      return (
        <Page title="Set up Loft">
          <p className="text-sm text-muted-foreground">
            {status.isOwnComputer === true
              ? "Open the Loft app on this computer. To use Loft in a browser too, set a password there in Settings → Sign-in."
              : "Loft has no password yet. Open the setup link in the server's log."}
          </p>
        </Page>
      );
  }
}

function Page({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  useEffect(endPlan, []);
  useRoom(useIsPhone());
  return (
    <main className="grid min-h-svh place-items-center overflow-y-auto bg-background p-4 text-foreground in-data-keyboard:h-(--phone-height) in-data-keyboard:min-h-0">
      <div className="grid w-full max-w-80 gap-5">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {children}
      </div>
    </main>
  );
}

/** Below the form, which is in the middle of the page and stays there. */
const Problem = ({ error, children }: { readonly error: Error | null; readonly children?: ReactNode }) =>
  error !== null && (
    <div className="absolute inset-x-0 top-full grid gap-4 pt-4">
      <p role="alert" className="text-sm text-error-foreground">
        {error.message}
      </p>
      {children}
    </div>
  );

/** Password managers keep a password by a name, and there is none to ask for. */
const Username = () => <input hidden readOnly name="username" autoComplete="username" value="loft" />;

// Not trimmed, unlike other fields.
const passwordIn = (form: HTMLFormElement, name: string): string => {
  const value = new FormData(form).get(name);
  return typeof value === "string" ? value : "";
};

function SignInPage({ passkeys }: { readonly passkeys: boolean }) {
  const signIn = useSignIn();
  const passkey = usePasskeySignIn();
  const pending = signIn.isPending || passkey.isPending;
  return (
    <Page title="Sign in to Loft">
      <form
        className="relative grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          passkey.reset();
          signIn.mutate({ password: passwordIn(event.currentTarget, "password") });
        }}
      >
        <Username />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required autoFocus />
        <Button type="submit" disabled={pending} isBusy={signIn.isPending}>
          Sign in
        </Button>
        {passkeys && (
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => {
              signIn.reset();
              passkey.mutate();
            }}
          >
            <FingerprintIcon />
            Use a passkey
          </Button>
        )}
        <Problem error={signIn.error ?? passkey.error} />
      </form>
    </Page>
  );
}

function SetUpPage({ secret, onDone }: { readonly secret: string; readonly onDone: () => void }) {
  const setUp = useSetUp();
  const [differ, setDiffer] = useState(false);
  return (
    <Page title="Choose a password">
      <p className="text-sm text-muted-foreground">
        This password protects everything in Loft, including your agents and environments.
      </p>
      <form
        className="relative grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const password = passwordIn(event.currentTarget, "password");
          const same = password === passwordIn(event.currentTarget, "again");
          setDiffer(!same);
          if (same) {
            setUp.mutate({ secret, password }, { onSuccess: onDone });
          }
        }}
      >
        <Username />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          autoFocus
          minLength={PASSWORD_LENGTH}
          placeholder={`At least ${PASSWORD_LENGTH} characters`}
        />
        <Field label="Again" name="again" type="password" autoComplete="new-password" required />
        <Button type="submit" isBusy={setUp.isPending}>
          Set password
        </Button>
        <Problem error={differ ? new Error("The passwords don't match") : setUp.error}>
          {setUp.error !== null && (
            <Button variant="ghost-muted" onClick={onDone}>
              Continue without the link
            </Button>
          )}
        </Problem>
      </form>
    </Page>
  );
}
