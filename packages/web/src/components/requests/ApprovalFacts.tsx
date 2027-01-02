import { usePluginActions } from "@loft/client/plugins/plugins";
import { useSecrets } from "@loft/client/queries/credentials";
import { detailOf } from "@loft/client/requests/approval";
import { givenIn } from "@loft/client/requests/given";
import type { AskOf } from "@loft/client/requests/requests";
import type { CredentialRef } from "@loft/domain/Credential";
import { showHidden } from "@loft/domain/hiddenText";
import type { KeyAsk } from "@loft/domain/KeyUse";
import { doubtOf, filesOf, strangeKeyOf } from "@loft/domain/keyWords";
import type { Request, SignUpAsk } from "@loft/domain/Request";
import { useViewSet } from "@loft/plugin/client/view";
import { InlineButton } from "@loft/ui/button";
import { Note } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { cn } from "@loft/ui/utils";
import { Fragment } from "react";

import { HandedOn } from "#/components/cite/HandedOn.tsx";
import { Given } from "#/components/requests/Given.tsx";
import { Changes, Words } from "#/components/requests/Words.tsx";

// What leave is asked for, on the card that waits and in the row that is left of it.

/** What the action comes to: a command, the arguments of a call, or the agent's own words. */
export function ActionWords({
  of,
  ask,
}: {
  readonly of: Pick<Request, "id">;
  readonly ask: Pick<AskOf<"Approval">, "action" | "key">;
}) {
  const { action } = ask;
  const detail = detailOf(ask, usePluginActions());
  const given = givenIn(action);
  const open = useViewSet("requests");
  const asJson = `${of.id} as JSON`;
  return (
    action.detail !== "" && (
      <figure className="grid gap-1">
        <figcaption className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          {detail.title}
          {given !== undefined && (
            <InlineButton
              tone="muted"
              onClick={() => {
                open.toggle(asJson);
              }}
            >
              {open.has(asJson) ? "Show rows" : "Show JSON"}
            </InlineButton>
          )}
        </figcaption>
        {detail.format === "diff" ? (
          <Changes of={of}>{action.detail}</Changes>
        ) : (
          <blockquote
            className={cn("rounded-lg bg-muted/60 px-3 py-2", detail.format === "code" && "font-mono text-xs")}
          >
            {given === undefined || open.has(asJson) ? (
              <Words of={of}>{action.detail}</Words>
            ) : (
              <Given of={of} given={given} />
            )}
          </blockquote>
        )}
      </figure>
    )
  );
}

/** What the agent says that it goes by, as it was said: whose words they are is Loft's to say. */
export const GoesByFacts = ({ ask: { asked } }: { readonly ask: Pick<AskOf<"Approval">, "asked"> }) =>
  asked?.goesBy !== undefined && (
    <figure className="grid gap-1">
      <figcaption className="text-xs text-muted-foreground">The agent goes by</figcaption>
      <HandedOn along={{ citations: asked.goesBy }} />
    </figure>
  );

interface SignUpFactsProps {
  readonly of: SignUpAsk;
  readonly keptAs: CredentialRef;
  /** Without it nothing can be chosen any more. */
  readonly onKeep?: (ref: CredentialRef) => void;
}

/** What an account is made with. */
export function SignUpFacts({ of: { username, length, isPasskey, choices }, keptAs, onKeep }: SignUpFactsProps) {
  const facts = [
    ["User name", username],
    isPasskey === true ? ["Passkey", "New"] : ["Password", `New, ${length} characters`],
    [
      "Saved as",
      choices === undefined || onKeep === undefined ? (
        keptAs
      ) : (
        <Select
          key={keptAs}
          aria-label="Saved as"
          className="w-auto"
          value={keptAs}
          options={choices.map((ref) => [ref, ref] as const)}
          onChange={onKeep}
        />
      ),
    ],
  ] as const;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      {facts.map(([name, value]) => (
        <Fragment key={name}>
          <dt className="max-w-40 text-muted-foreground wrap-anywhere">{showHidden(name)}</dt>
          <dd className="wrap-anywhere">{typeof value === "string" ? showHidden(value) : value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** What is known of a signature beside the agent's words, and of what is not. */
export function KeyFacts({ of: { ref, use, at } }: { readonly of: KeyAsk }) {
  const doubt = doubtOf(use);
  const hostKey = strangeKeyOf(use);
  const files = filesOf(use);
  return (
    <>
      {doubt !== undefined && <Note tone="warning">{doubt}</Note>}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        {hostKey !== undefined && (
          <>
            <dt className="text-muted-foreground">Host key</dt>
            <dd className="font-mono text-xs leading-5 break-all select-all">{hostKey}</dd>
          </>
        )}
        {files.length > 0 && (
          <>
            <dt className="text-muted-foreground">One of</dt>
            <dd className="font-mono text-xs leading-5 wrap-anywhere">
              {files.map((file) => (
                <p key={file}>{file}</p>
              ))}
            </dd>
          </>
        )}
        {use._tag === "Filling" && <UserName credential={ref} />}
        <dt className="text-muted-foreground">{use._tag === "Filling" ? "Browser" : "At"}</dt>
        <dd className="wrap-anywhere">{at}</dd>
      </dl>
    </>
  );
}

/** Whose login it is, as the keychain has it. */
function UserName({ credential }: { readonly credential: CredentialRef }) {
  const secret = useSecrets().data?.secrets.find(({ ref }) => ref === credential);
  const username = secret?.login?.username ?? null;
  return (
    username !== null && (
      <>
        <dt className="text-muted-foreground">User name</dt>
        <dd className="wrap-anywhere">{username}</dd>
      </>
    )
  );
}
