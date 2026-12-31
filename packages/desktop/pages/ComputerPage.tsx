import type { ComputerRules } from "@loft/domain/Computer";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { Note } from "@loft/ui/notes";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { useState } from "react";

import { ChooseFolder, RemoveComputer, SaveComputer } from "../src/contract.ts";
import type { ChosenFolder, ComputerSaved, ComputerShown } from "../src/contract.ts";
import { ComputerFolders } from "./ComputerFolders.tsx";
import { ComputerFooter } from "./ComputerFooter.tsx";
import { ComputerNetwork } from "./ComputerNetwork.tsx";
import { ComputerTickets } from "./ComputerTickets.tsx";
import { nameOf } from "./problems.ts";
import { askShell } from "./shell.ts";
import type { ShellSilent } from "./shell.ts";
import { useSteady } from "./useSteady.ts";

/** What programs of most kinds of work ask for. It is in sight, and each goes with one press. */
const AT_FIRST: ComputerRules = {
  folders: [],
  network: "list",
  sites: ["registry.npmjs.org", "github.com"],
};
const NO_ANSWER = { _tag: "Problem", words: "The app isn't responding. Try again." } as const;
/** Has the person choose a folder, by a dialog of the system. */
const choose = (use: (chosen: ChosenFolder) => void) => {
  askShell(ChooseFolder, null).pipe(
    Effect.catchTag("ShellSilent", () => Effect.succeed(NO_ANSWER)),
    Effect.map(use),
    Effect.runFork,
  );
};

/** Where the person says what agents get of this computer. No server has a say in it, nor sees it before it is saved. */
export function ComputerPage({ first }: { readonly first: ComputerShown }) {
  const { server, now, problem, openWay } = first;
  const [rules, setRules] = useState(now?.rules ?? AT_FIRST);
  /** The paths of what is to be taken away, of all that was dropped into conversations. */
  const [taken, setTaken] = useState<ReadonlyArray<string>>([]);
  const [saved, setSaved] = useState<ComputerSaved>();
  /** What has not been done, if there is a problem. */
  const [refused, setRefused] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const isSteady = useSteady();
  const isOther = now !== null && now.server !== server;

  const change = (next: Partial<ComputerRules>) => {
    setSaved(undefined);
    setRules((before) => ({ ...before, ...next }));
  };
  const run = (asking: Effect.Effect<ComputerSaved, ShellSilent>, otherwise: string) => {
    setIsBusy(true);
    setRefused(otherwise);
    asking.pipe(
      Effect.catchTag("ShellSilent", () => Effect.succeed(NO_ANSWER)),
      Effect.map((answer) => {
        setSaved(answer);
        setIsBusy(false);
      }),
      Effect.runFork,
    );
  };
  const isChanged = now === null || taken.length > 0 || !Equal.equals(now.rules, rules);
  const tickets = (now?.tickets ?? []).filter(({ path }) => !taken.includes(path));

  return (
    <main className="flex min-h-svh flex-col">
      <div className="grid flex-1 content-start gap-5 p-6 pt-12">
        <header className="grid gap-1">
          <h1 className="text-xl font-semibold tracking-tight">
            {now === null
              ? "Let agents work on this computer?"
              : isOther
                ? "This computer is connected to another Loft"
                : "What agents can use on this computer"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {isOther ? "It belongs to" : "For"} the Loft at{" "}
            <strong className="font-medium text-foreground">{nameOf(isOther ? now.server : server)}</strong>.{" "}
            {isOther
              ? `A computer can only be connected to one Loft. Remove it first, then add it to ${nameOf(server)}.`
              : "Agents only see what you choose here."}
          </p>
        </header>
        {problem !== null && (
          <Note tone="bad" role="alert">
            <span className="whitespace-pre-line">{problem}</span>
          </Note>
        )}
        {!isOther && (
          <>
            <ComputerFolders
              folders={rules.folders}
              home={first.home}
              closes={first.closes}
              onChange={(folders) => {
                change({ folders });
              }}
              onChoose={choose}
            />
            <ComputerTickets
              tickets={tickets}
              onTake={(path) => {
                setSaved(undefined);
                setTaken((before) => [...before, path]);
              }}
            />
            <ComputerNetwork rules={rules} onChange={change} />
          </>
        )}
      </div>
      <ComputerFooter
        first={first}
        saved={saved}
        refused={refused}
        isBusy={isBusy}
        maySave={isSteady && isChanged && (now !== null || rules.folders.length > 0)}
        onSave={(mayEnd) => {
          run(
            askShell(SaveComputer, { rules, taken, mayEnd, anyway: openWay !== null }),
            now === null ? "Couldn't add this computer" : "Couldn't save your changes",
          );
        }}
        onRemove={() => {
          setRemoving(true);
        }}
      />
      <DialogPresence>
        {removing ? (
          <ConfirmDialog
            title="Remove this computer?"
            description="Running commands stop, and Loft Link is removed from this computer. Your folders stay as they are."
            action="Remove"
            onConfirm={() =>
              Effect.runPromise(
                Effect.sync(() => {
                  run(askShell(RemoveComputer, null), "Couldn't remove this computer");
                }),
              )
            }
            onClose={() => {
              setRemoving(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </main>
  );
}
