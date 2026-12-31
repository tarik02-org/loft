import type { Listed, Noted } from "@loft/domain/Licenses";
import { LicenseDialog, LicenseList } from "@loft/ui/Licenses";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import * as Effect from "effect/Effect";
import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import { OpenChromium } from "../src/contract.ts";
import { askShell } from "./shell.ts";

/** What others made that is in the shell. The page of the settings has what is in Loft itself. */
export function LicensesPage({ all }: { readonly all: ReadonlyArray<Noted> }) {
  const [open, setOpen] = useState<Listed>();
  const noted = all.find(({ name, version }) => name === open?.name && version === open.version);
  return (
    <main className="grid content-start gap-5 p-6 pt-12">
      <header className="flex items-center justify-between gap-4 px-3 sm:px-4">
        <h1 className="text-xl font-semibold tracking-tight">Licenses</h1>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            askShell(OpenChromium, null).pipe(Effect.ignore, Effect.runFork);
          }}
        >
          Chromium
          <ExternalLinkIcon />
        </Button>
      </header>
      <LicenseList all={all} onOpen={setOpen} />
      <DialogPresence>
        {open === undefined ? undefined : (
          <LicenseDialog
            one={open}
            noted={noted}
            onClose={() => {
              setOpen(undefined);
            }}
          />
        )}
      </DialogPresence>
    </main>
  );
}
