import { Button } from "@loft/ui/button";
import { Field } from "@loft/ui/fields";
import { Note } from "@loft/ui/notes";
import { ArrowLeftIcon, ArrowRightIcon } from "lucide-react";
import { useState } from "react";

import { readAddress } from "../src/address.ts";
import type { Server } from "../src/address.ts";
import type { Problem } from "../src/ServerProblem.ts";
import { tell } from "./problems.ts";
import { Stage } from "./Stage.tsx";

interface ConnectPageProps {
  /** Goes back to the server picker or the question where Loft is to run. */
  readonly onBack: (() => void) | undefined;
  /** The host that a link leads to. */
  readonly offered: string | null;
  /** The one that is asked now. */
  readonly asked: Server | undefined;
  readonly failed: { readonly server: Server; readonly problem: Problem } | null;
  /** What the shell was asked and could not do. */
  readonly trouble: string | undefined;
  /** Another address is written. */
  readonly onWrite: () => void;
  readonly onConnect: (server: Server, isOpenWell: boolean) => void;
}

/** Asks for the address of a server to connect to. */
export function ConnectPage({ onBack, offered, asked, failed, trouble, onWrite, onConnect }: ConnectPageProps) {
  const [written, setWritten] = useState(offered ?? "");
  const [isUnreadable, setIsUnreadable] = useState(false);
  const address = readAddress(written);
  const isAsking = asked !== undefined;
  const told = failed === null || isAsking ? undefined : tell(failed.problem, failed.server);
  const isOpenWay = failed?.problem.reason === "open";
  return (
    <Stage title="Connect to a server">
      <p className="-mt-3 text-sm text-muted-foreground">Enter the address you use to open Loft in your browser.</p>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          setIsUnreadable(address._tag === "Unreadable");
          if (address._tag === "Server") {
            onConnect(address.origin, isOpenWay && address.origin === failed.server);
          }
        }}
      >
        <Field
          label="Server address"
          required
          autoFocus
          spellCheck={false}
          autoCapitalize="off"
          placeholder="loft.example.com"
          value={written}
          onChange={({ target }) => {
            setWritten(target.value);
            setIsUnreadable(false);
            onWrite();
          }}
        />
        {offered !== null && written === offered && (
          <Note tone="warning">
            You opened a link to a server you haven't connected to before. Connect only if you trust it.
          </Note>
        )}
        {address._tag === "Exposed" && (
          <Note tone="bad" role="alert">
            Without HTTPS, anyone on the network path could read your password. Use {address.secure}
          </Note>
        )}
        {isUnreadable && (
          <Note tone="bad" role="alert">
            This isn't a valid address. Enter one like loft.example.com
          </Note>
        )}
        {told !== undefined && (
          <Note tone={isOpenWay ? "warning" : "bad"} role="alert">
            {told.says}.
          </Note>
        )}
        {trouble !== undefined && (
          <Note tone="bad" role="alert">
            {trouble}
          </Note>
        )}
        <div className="mt-2 flex items-center justify-between gap-2">
          {onBack !== undefined && (
            <Button variant="ghost-muted" disabled={isAsking} onClick={onBack} className="-ms-3">
              <ArrowLeftIcon />
              Back
            </Button>
          )}
          <Button className="ms-auto" type="submit" isBusy={isAsking} disabled={address._tag === "Exposed"}>
            {isOpenWay ? "Connect anyway" : "Connect"} <ArrowRightIcon />
          </Button>
        </div>
      </form>
    </Stage>
  );
}
