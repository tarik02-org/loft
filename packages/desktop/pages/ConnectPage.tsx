import { Button } from "@loft/ui/button";
import { Field } from "@loft/ui/fields";
import { Note } from "@loft/ui/notes";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { readAddress } from "../src/address.ts";
import type { Server } from "../src/address.ts";
import type { Problem } from "../src/ServerProblem.ts";
import { nameOf, tell } from "./problems.ts";

interface ConnectPageProps {
  readonly servers: ReadonlyArray<Server>;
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
  readonly onForget: (server: Server) => void;
}

/** Asks for the address of a server, or for one that is known. */
export function ConnectPage({
  servers,
  offered,
  asked,
  failed,
  trouble,
  onWrite,
  onConnect,
  onForget,
}: ConnectPageProps) {
  const [written, setWritten] = useState(offered ?? "");
  const [isUnreadable, setIsUnreadable] = useState(false);
  const address = readAddress(written);
  const isAsking = asked !== undefined;
  const told = failed === null || isAsking ? undefined : tell(failed.problem, failed.server);
  const isOpenWay = failed?.problem.reason === "open";
  return (
    <main className="mx-auto grid min-h-svh w-full max-w-sm content-center gap-6 p-6">
      <h1 className="text-xl font-semibold tracking-tight">Connect to Loft</h1>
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
        <Button type="submit" disabled={isAsking || address._tag === "Exposed"}>
          {isAsking ? "Connecting…" : isOpenWay ? "Connect anyway" : "Connect"}
        </Button>
      </form>
      {servers.length > 0 && (
        <ul aria-label="Servers" className="grid gap-1 border-t pt-4">
          {servers.map((server) => (
            <li key={server} className="flex items-center gap-1">
              <Button
                variant="ghost"
                className="min-w-0 flex-1 justify-start"
                disabled={isAsking}
                onClick={() => {
                  onConnect(server, false);
                }}
              >
                <span className="truncate">{nameOf(server)}</span>
              </Button>
              <Button
                variant="ghost-muted"
                size="icon"
                aria-label={`Remove ${nameOf(server)}`}
                title="Remove this server and sign out"
                disabled={isAsking}
                onClick={() => {
                  onForget(server);
                }}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
