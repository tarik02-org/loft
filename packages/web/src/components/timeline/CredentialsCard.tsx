import { useCardNow } from "@loft/client/queries/credentials";
import { useCredentials } from "@loft/client/queries/lists";
import { SECRET_KIND } from "@loft/client/settings/secrets";
import { plainNameOf, isKey } from "@loft/domain/Credential";
import type { CardCredential, CardCredentialNow, CredentialCard } from "@loft/domain/CredentialCard";
import { showHidden } from "@loft/domain/hiddenText";
import { CREDENTIAL_ICONS } from "@loft/plugin/kit/CredentialField";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { exactly } from "@loft/ui/dayTime";
import { CopyButton } from "@loft/ui/parts";
import { useState } from "react";
import type { ReactNode } from "react";

import { HiddenValue } from "#/components/settings/keychain/HiddenValue.tsx";
import { usePassing } from "#/components/settings/keychain/hidden.ts";
import type { Passing } from "#/components/settings/keychain/hidden.ts";
import { KeepDialog } from "#/components/settings/keychain/KeepDialog.tsx";

const Line = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <div className="grid items-start gap-x-3 @md:grid-cols-[5.5rem_minmax(0,1fr)]">
    <dt className="text-xs leading-6 text-muted-foreground">{label}</dt>
    <dd className="min-w-0">{children}</dd>
  </div>
);

const Plain = ({
  text,
  label,
  isMono = false,
}: {
  readonly text: string;
  readonly label: string;
  readonly isMono?: boolean;
}) => (
  <div className="flex min-w-0 items-start gap-1">
    <span
      className={
        isMono ? "min-w-0 flex-1 font-mono text-xs leading-6 break-all" : "min-w-0 flex-1 leading-6 wrap-anywhere"
      }
    >
      {text}
    </span>
    <CopyButton text={text} label={label} size="icon-xs" />
  </div>
);

interface CardRowProps {
  readonly card: CredentialCard;
  readonly credential: CardCredential;
  /** How it is, once that is known. */
  readonly now: CardCredentialNow | undefined;
  readonly passing: Passing;
}

function CardRow({ card: { id }, credential: { ref: shown, kind, note }, now, passing }: CardRowProps) {
  const credentials = useCredentials();
  const [isKeeping, setKeeping] = useState(false);
  // It gets another name as it is moved to a project, or from one.
  const ref = now?.ref ?? shown;
  const Icon = CREDENTIAL_ICONS[kind];
  const isGone = now?.state === "gone";
  const kept = credentials.find((one) => one.ref === ref);
  const hides = kind === "login" ? "Password" : "Value";
  // Until it is known, there is room for what one of its kind mostly has.
  const hasValue = now?.hasValue ?? !isKey(kind);
  return (
    <li className="grid gap-2 px-4 py-3">
      <div className="flex min-w-0 items-start gap-2">
        <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-icon-muted" />
        <div className="min-w-0 flex-1">
          <p className="wrap-anywhere">
            <span className="font-medium">{plainNameOf(ref)}</span>
            <span className="text-xs text-muted-foreground">
              {" · "}
              {[SECRET_KIND[kind], ...(now?.keptIn === undefined ? [] : [now.keptIn])].join(" in ")}
            </span>
          </p>
          {note !== undefined && <p className="text-muted-foreground wrap-anywhere">{showHidden(note)}</p>}
        </div>
        {now?.isOfThread === true && kept !== undefined && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setKeeping(true);
            }}
          >
            Keep for good…
          </Button>
        )}
      </div>
      {isGone ? (
        <p className="text-xs text-warning-foreground">
          {kept === undefined
            ? "It's no longer in the keychain."
            : "It was deleted. Another credential has this name now."}
        </p>
      ) : (
        <dl className="grid gap-1">
          {(kind === "login" || now?.username !== undefined) && now?.username !== "" && (
            <Line label="User name">
              {now?.username === undefined ? (
                <span className="leading-6"> </span>
              ) : (
                <Plain text={now.username} label="Copy the user name" />
              )}
            </Line>
          )}
          {hasValue && (
            <Line label={hides}>
              <HiddenValue
                hidden={{ ref, what: "value", card: id }}
                called={`${hides.toLowerCase()} of ${plainNameOf(ref)}`}
                passing={passing}
                isDisabled={now === undefined}
              />
            </Line>
          )}
          {now?.hasCode === true && (
            <Line label="Code">
              <HiddenValue
                hidden={{ ref, what: "code", card: id }}
                called={`one-time code of ${plainNameOf(ref)}`}
                passing={passing}
              />
            </Line>
          )}
          {now?.publicKey !== undefined && (
            <Line label="Public key">
              <Plain text={now.publicKey} label="Copy the public key" isMono />
            </Line>
          )}
        </dl>
      )}
      {now?.changedAt !== undefined && (
        <p className="text-xs text-warning-foreground">{`Its value was changed after this, on ${exactly(now.changedAt)}.`}</p>
      )}
      {now?.problem !== undefined && <p className="text-xs wrap-anywhere text-error-foreground">{now.problem}</p>}
      <DialogPresence>
        {isKeeping && kept !== undefined ? (
          <KeepDialog
            credential={kept}
            onClose={() => {
              setKeeping(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </li>
  );
}

/** Credentials that the agent has shown. The thread has their names alone. */
export function CredentialsCard({ card }: { readonly card: CredentialCard }) {
  const { data, error } = useCardNow(card.id);
  const passing = usePassing();
  return (
    <section aria-label="Credentials" className="@container max-w-xl rounded-2xl border bg-card text-sm shadow-xs/5">
      <ul className="divide-y">
        {card.credentials.map((credential, index) => (
          <CardRow
            key={credential.ref}
            card={card}
            credential={credential}
            // In the same order: by its name it may not be found any more.
            now={data?.[index]}
            passing={passing}
          />
        ))}
      </ul>
      {error !== null && (
        <p className="border-t px-4 py-2 text-xs wrap-anywhere text-error-foreground">
          {"entity" in error
            ? "The thread that showed these was deleted. You can still find them in Settings → Keychain."
            : error.message}
        </p>
      )}
    </section>
  );
}
