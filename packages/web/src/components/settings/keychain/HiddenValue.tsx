import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import { takeOut } from "@loft/client/queries/credentials";
import type { TakenOut } from "@loft/client/queries/credentials";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { CopyButton } from "@loft/ui/parts";
import { answered } from "@loft/utils/answering";
import * as Effect from "effect/Effect";
import { CopyIcon } from "lucide-react";
import { useState } from "react";

import { useValueForNow } from "#/components/settings/keychain/hidden.ts";
import type { Hidden, Passing } from "#/components/settings/keychain/hidden.ts";
import { TakeOutDialog } from "#/components/settings/keychain/TakeOutDialog.tsx";
import { ValueText } from "#/components/settings/keychain/ValueText.tsx";

interface HiddenValueProps {
  readonly hidden: Hidden;
  /** What it is: `password of loft/github`. */
  readonly called: string;
  /** Where one proof does for several. */
  readonly passing?: Passing;
  readonly isDisabled?: boolean;
}

/** Something that the keychain hides. It comes from the server as the person presses, and not before. */
export function HiddenValue({ hidden, called, passing, isDisabled = false }: HiddenValueProps) {
  const { value, keep, letGo } = useValueForNow();
  const [wish, setWish] = useState<"Show" | "Copy">();
  const pass = passing?.pass;

  const taking = (by: string): ReturnType<typeof takeOut> =>
    takeOut({ ...hidden, proof: { _tag: "Pass", pass: by } }).pipe(
      Effect.tapErrorTag("SignInRefused", () =>
        Effect.sync(() => {
          passing?.forget();
        }),
      ),
    );
  const showing = useChanging((by: string) => Effect.map(taking(by), keep));
  const onTaken = (taken: TakenOut) => {
    passing?.keep(taken);
    if (wish === "Show") {
      keep(taken);
    }
    return wish === "Show";
  };

  return (
    <>
      <div className="flex min-w-0 items-start gap-1">
        <div className="min-w-0 flex-1">
          <ValueText value={value} />
          {showing.error !== null && value === undefined && (
            <p className="text-xs wrap-anywhere text-error-foreground">{showing.error.message}</p>
          )}
        </div>
        <Button
          size="xs"
          variant="ghost-muted"
          className="w-12"
          disabled={isDisabled}
          isBusy={showing.isPending}
          aria-label={`${value === undefined ? "Show" : "Hide"} the ${called}`}
          onClick={() => {
            if (value !== undefined) {
              letGo();
            } else if (pass === undefined) {
              setWish("Show");
            } else {
              showing.mutate(pass, { failed: SHOWN_HERE });
            }
          }}
        >
          {value === undefined ? "Show" : "Hide"}
        </Button>
        {value === undefined && pass === undefined ? (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            disabled={isDisabled}
            aria-label={`Copy the ${called}`}
            title="Copy"
            onClick={() => {
              setWish("Copy");
            }}
          >
            {/* As large as that of `CopyButton`, which takes its place. */}
            <CopyIcon className="size-3" />
          </Button>
        ) : (
          <CopyButton
            text={() => value ?? answered(Effect.map(taking(pass ?? ""), (taken) => taken.value))}
            label={`Copy the ${called}`}
            size="icon-xs"
            disabled={isDisabled}
          />
        )}
      </div>
      <DialogPresence>
        {wish === undefined ? undefined : (
          <TakeOutDialog
            hidden={hidden}
            called={called}
            wish={wish}
            {...(passing === undefined
              ? {}
              : { description: "For two minutes, you won't be asked again for what is on this card." })}
            onTaken={onTaken}
            onClose={() => {
              setWish(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}
