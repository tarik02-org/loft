import { isAskedOften, useHarnessKinds, useHarnessLook, useSignInTo } from "@loft/client/queries/harnesses";
import { useEnvironments } from "@loft/client/queries/lists";
import type { Harness, HarnessState } from "@loft/domain/Harness";
import { ProviderName } from "@loft/domain/Provider";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { MakerMark } from "@loft/ui/MakerMark";
import { ShownMark } from "@loft/ui/ShownThing";
import { Button } from "@loft/ui/button";
import { useClosedByBack } from "@loft/ui/closing";
import { DialogPresence, FormDialog, dialogLater } from "@loft/ui/dialogs";
import { State } from "@loft/ui/notes";
import type { Tone } from "@loft/ui/notes";
import { CopyButton } from "@loft/ui/parts";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { modelIdOf, vendorOf } from "@loft/domain/Model";
import { ArrowLeftIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { useHarnessFields } from "#/components/settings/providers/useHarnessFields.tsx";

const SignInTerminal = dialogLater(() =>
  import("#/components/settings/providers/SignInTerminal.tsx").then((part) => part.SignInTerminal),
);

const day = new Intl.DateTimeFormat("en", { day: "numeric", month: "long" });

const percent = new Intl.NumberFormat("en", { style: "percent" });

const SAID: Readonly<Record<HarnessState["_tag"], readonly [Tone, string]>> = {
  Ready: ["good", "Signed in"],
  SignedOut: ["warning", "Not signed in"],
  TooOld: ["bad", "Too old"],
  Missing: ["bad", "Not installed"],
  Getting: ["quiet", "Installing"],
  Failed: ["bad", "Not installed"],
  Away: ["bad", "Unreachable"],
};

/** In place of how it does. */
export const TurnedOff = () => <State tone="quiet">Turned off</State>;

/** How it does, in a list of providers. */
export function HarnessStanding({ harness: { state, signIn, models } }: { readonly harness: Harness }) {
  if (signIn === null) {
    return <State tone="quiet">Its plugin is off</State>;
  }
  if (state === null) {
    return <State tone="quiet">Not checked yet</State>;
  }
  const [tone, words] = SAID[state._tag];
  return (
    <State tone={tone}>
      {state._tag === "Ready"
        ? `${models.length} models`
        : state._tag === "Getting"
          ? percent.format(state.part)
          : words}
    </State>
  );
}

/** What it is, and where. */
export function useHarnessDetail() {
  const kinds = useHarnessKinds();
  const environments = useEnvironments();
  return ({ kind, environmentId, repository }: Harness) =>
    [
      kinds.find(({ id }) => id === kind)?.name ?? kind,
      environments.find(({ id }) => id === environmentId)?.name ?? "No environment",
      ...(repository === null ? [] : [repository.address]),
    ].join(" · ");
}

const wordsOf = (
  { state, program, repository }: Pick<Harness, "program" | "repository" | "state">,
  version: string,
): string => {
  switch (state?._tag) {
    case undefined:
      return "";
    case "Ready":
      return [
        `Version ${state.version}`,
        ...(state.until === null ? [] : [`signed in until ${day.format(state.until)}`]),
      ].join(", ");
    case "SignedOut":
      return `Version ${state.version}`;
    case "TooOld":
      return `Version ${state.version}, but ${state.least} or newer is needed`;
    case "Missing":
      return program ?? "";
    case "Getting":
      return [...(repository === null ? [`Version ${version}`] : []), percent.format(state.part)].join(", ");
    case "Failed":
    case "Away":
      return state.detail;
  }
};

/** Whether its program is on the host, so that somebody can sign in there. */
const isThere = (state: HarnessState | null): boolean =>
  state?._tag === "Ready" || state?._tag === "SignedOut" || state?._tag === "TooOld";

interface HarnessPageProps {
  readonly harness: Harness;
  readonly onBack: () => void;
}

/** One program that somebody signs in to: how it does, how one signs in, and its models. */
export function HarnessPage({ harness, onBack }: HarnessPageProps) {
  const { name, kind: kindId, environmentId, state, signIn, models } = harness;
  const isOff = useTurnedOff(PROVIDERS).isOff(name);
  const look = useHarnessLook(name, !isOff);
  const kind = useHarnessKinds().find(({ id }) => id === kindId);
  const detail = useHarnessDetail()(harness);
  const host = useEnvironments().find(({ id }) => id === environmentId)?.name;
  const [isChanging, setChanging] = useState(false);
  const [isSigningIn, setSigningIn] = useState(false);
  const opening = useSignInTo();
  const openSignIn = () => {
    opening.mutate(name, { failed: SHOWN_HERE });
  };
  useClosedByBack(useIsPhone(), onBack);
  return (
    <>
      <span hidden data-alone="" />
      <Button size="xs" variant="ghost-muted" className="-mb-5 ms-1 self-start max-md:hidden" onClick={onBack}>
        <ArrowLeftIcon />
        All providers
      </Button>
      <SettingsSection
        id={name}
        title={name}
        description={detail}
        action={
          <>
            <Button
              size="xs"
              variant="outline"
              isBusy={look.isFetching && !isAskedOften(state)}
              onClick={() => {
                void look.refetch();
              }}
            >
              <RefreshCwIcon />
              Check
            </Button>
            {kind !== undefined && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setChanging(true);
                }}
              >
                Change…
              </Button>
            )}
          </>
        }
      >
        <SettingsRow
          id={null}
          title={(state?._tag === "Ready" ? state.plan : null) ?? kind?.name ?? kindId}
          description={wordsOf(harness, kind?.version ?? "")}
          state={
            isOff ? (
              <TurnedOff />
            ) : state === null ? (
              <State tone="quiet">Not checked yet</State>
            ) : (
              <State tone={SAID[state._tag][0]}>{SAID[state._tag][1]}</State>
            )
          }
          control={
            kind !== undefined &&
            (state?._tag === "Missing" || state?._tag === "TooOld") && (
              <a href={kind.home} target="_blank" rel="noreferrer" className="text-xs underline underline-offset-2">
                How to install it
              </a>
            )
          }
        />
        {/* It stays once somebody has signed in, so that nothing below moves: by it they change the account too. */}
        {signIn !== null && host !== undefined && isThere(state) && (
          <SettingsRow
            id={null}
            title="Sign in"
            description={`In a terminal on ${host}`}
            control={
              <Button
                size="xs"
                variant={state?._tag === "SignedOut" ? "default" : "outline"}
                onClick={() => {
                  openSignIn();
                  setSigningIn(true);
                }}
              >
                {state?._tag === "Ready" ? "Sign in again…" : "Sign in…"}
              </Button>
            }
          >
            <div className="flex items-center gap-1 text-muted-foreground">
              <code className="min-w-0 truncate font-mono text-xs">{signIn}</code>
              <CopyButton text={signIn} label="Copy the command" size="icon-xs" />
            </div>
          </SettingsRow>
        )}
      </SettingsSection>
      {models.length > 0 && (
        <SettingsSection id={null} title="Models">
          <ul className="grid gap-1 px-3 py-3 sm:px-4">
            {models.map(({ id, name: called, made }) => (
              <li key={id} className="relative flex min-h-7 items-center gap-2 text-sm">
                <ShownMark id={modelIdOf(name, id)} />
                <MakerMark
                  vendor={vendorOf({ id: modelIdOf(name, id), ...(made === undefined ? {} : { made }) })}
                  className="size-4 shrink-0"
                />
                {called}
              </li>
            ))}
          </ul>
        </SettingsSection>
      )}
      <DialogPresence>
        {isChanging && kind !== undefined ? (
          <HarnessDialog
            harness={harness}
            kind={kind}
            onClose={() => {
              setChanging(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
      <DialogPresence>
        {isSigningIn && host !== undefined ? (
          <SignInTerminal
            name={name}
            host={host}
            opening={opening}
            onOpenAgain={openSignIn}
            onEnded={() => {
              void look.refetch();
            }}
            onClose={() => {
              setSigningIn(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}

interface HarnessDialogProps {
  readonly harness: Harness;
  readonly kind: NonNullable<ReturnType<typeof useHarnessKinds>[number]>;
  readonly onClose: () => void;
}

function HarnessDialog({ harness, kind, onClose }: HarnessDialogProps) {
  const { fields, save } = useHarnessFields(kind, harness);
  return (
    <FormDialog
      title={harness.name}
      action="Save"
      onClose={onClose}
      onSubmit={(form) => save(form, ProviderName.make(harness.name))}
    >
      {fields}
    </FormDialog>
  );
}
