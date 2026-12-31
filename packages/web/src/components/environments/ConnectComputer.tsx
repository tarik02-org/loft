import { useInvitation, useInvite, useUninvite } from "@loft/client/queries/computers";
import { useRemoveEnvironment } from "@loft/client/queries/environments";
import { useComputers, useEnvironments } from "@loft/client/queries/lists";
import type { Environment, EnvironmentId } from "@loft/domain/Environment";
import { scriptCommand, scriptCommandForWindows } from "@loft/domain/ownTls";
import { SHOWN_HERE, UNSAID } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { ModalView } from "@loft/ui/dialogs";
import { FieldGroup } from "@loft/ui/fields";
import { OpenWay } from "@loft/ui/notes";
import { Command } from "@loft/ui/parts";
import { Spinner } from "@loft/ui/spinner";
import { useNow } from "@loft/ui/useNow";
import { useEffect, useEffectEvent } from "react";

interface ConnectComputerProps {
  readonly onConnected?: ((environment: Environment) => void) | undefined;
  readonly onClose: () => void;
}

const SYSTEMS: Readonly<Record<string, string>> = { macos: "macOS", linux: "Linux", windows: "Windows" };

const SeeIt = ({ address }: { readonly address: string }) => (
  <a href={address} target="_blank" rel="noreferrer" className="underline underline-offset-2">
    See what it does
  </a>
);

const Waits = ({ children }: { readonly children: string }) => (
  <p role="status" className="flex items-center gap-2 text-muted-foreground">
    <Spinner size="xs" tone="muted" />
    {children}
  </p>
);

/** Adds a person's own computer: a command to run on it, and then the first folder. It goes on by itself. */
export function ConnectComputer({ onConnected, onClose }: ConnectComputerProps) {
  const invitation = useInvitation().data;
  const { mutate: invite, ...invited } = useInvite();
  const { mutate: uninvite } = useUninvite();
  const begin = useEffectEvent(() => {
    invite(false, { failed: SHOWN_HERE });
  });
  const end = useEffectEvent(() => {
    // The word runs out by itself soon, and nobody is there to be told.
    uninvite(false, { failed: UNSAID });
  });
  // The word is good for as long as the whole of this is there. The computer that has used it stays.
  useEffect(() => {
    begin();
    return () => {
      end();
    };
  }, []);
  return invitation?._tag === "Used" ? (
    <FirstFolder {...invitation} onConnected={onConnected} onClose={onClose} />
  ) : (
    <Invite
      {...invited}
      isOver={invitation?._tag === "None"}
      onAgain={() => {
        invite(false, { failed: SHOWN_HERE });
      }}
      onClose={onClose}
    />
  );
}

interface InviteProps extends Pick<ConnectComputerProps, "onClose"> {
  readonly data: { readonly word: string; readonly until: number; readonly pin: string | null } | undefined;
  readonly error: Error | null;
  readonly isPending: boolean;
  /** Whether Loft knows of no word any more. */
  readonly isOver: boolean;
  readonly onAgain: () => void;
}

function Invite({ data, error, isPending, isOver, onAgain, onClose }: InviteProps) {
  const now = useNow();
  const hasRunOut = data !== undefined && (data.until <= now || (isOver && !isPending));
  const { origin } = window.location;
  const shell = data === undefined ? undefined : { path: `/link/${data.word}`, pin: data.pin };
  const windows = data === undefined ? undefined : { path: `/link/windows/${data.word}`, pin: data.pin };
  return (
    <ModalView
      title="New environment"
      description="Connect one of your computers, even behind a router. Agents only see the folders you choose on it."
      error={error}
      closing="Close"
      actions={hasRunOut && <Button onClick={onAgain}>New command</Button>}
      onClose={onClose}
    >
      {hasRunOut && <p>This command has expired.</p>}
      {shell !== undefined && windows !== undefined && !hasRunOut && (
        <>
          {shell.pin === null && <OpenWay at={window.location} />}
          <FieldGroup
            label="Run this on the computer"
            hint={
              <>
                For Linux and macOS, no administrator needed. Works for one computer, for ten minutes.{" "}
                <SeeIt address={shell.path} />
              </>
            }
          >
            <Command text={scriptCommand(origin, shell)} label="Copy the command" />
          </FieldGroup>
          <FieldGroup
            label="Or on Windows, in PowerShell"
            hint={
              <>
                Windows asks for an administrator once. <SeeIt address={windows.path} />
              </>
            }
          >
            <Command text={scriptCommandForWindows(origin, windows)} label="Copy the command for Windows" />
          </FieldGroup>
          <Waits>Waiting for the computer to connect</Waits>
        </>
      )}
    </ModalView>
  );
}

function FirstFolder({
  environmentId,
  name: called,
  system,
  address,
  onConnected,
  onClose,
}: Pick<ConnectComputerProps, "onConnected" | "onClose"> & {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly system: string;
  readonly address: string;
}) {
  const remove = useRemoveEnvironment();
  const environment = useEnvironments().find(({ id }) => id === environmentId);
  const rules = useComputers().find((one) => one.environmentId === environmentId)?.rules;
  const folders = (rules?.folders ?? []).filter(({ access }) => access !== "none");
  const [first] = folders;
  return (
    <ModalView
      title={`${environment?.name ?? "Your computer"} is connected`}
      description={`It calls itself “\u2068${called}\u2069”, runs ${SYSTEMS[system] ?? system} and connected from ${address === "" ? "an unknown address" : address}.`}
      error={remove.error}
      refusal={
        <Button
          variant="destructive-outline"
          disabled={remove.isPending}
          onClick={() => {
            remove.mutate(environmentId, { failed: SHOWN_HERE, onSuccess: onClose });
          }}
        >
          Not mine
        </Button>
      }
      actions={
        <Button
          variant={first === undefined ? "outline" : "default"}
          onClick={() => {
            if (environment !== undefined) {
              onConnected?.(environment);
            }
            onClose();
          }}
        >
          Done
        </Button>
      }
      onClose={onClose}
    >
      {first === undefined ? (
        <>
          <FieldGroup
            label="Agents can't see anything on it yet. Allow a folder on the computer"
            hint="Add --read to make it read only. Allow a site the same way, by its name."
          >
            <Command
              text={
                system === "windows"
                  ? `& "$HOME\\.loft\\bin\\loft.exe" link allow "$HOME\\work"`
                  : "~/.loft/bin/loft link allow ~/work"
              }
              label="Copy the command"
            />
          </FieldGroup>
          <Waits>Waiting for the first folder</Waits>
        </>
      ) : (
        <p>
          Agents can work in <span className="font-mono text-xs">{folders.map(({ path }) => path).join(", ")}</span>.
          Add more folders on the computer in the same way.
        </p>
      )}
    </ModalView>
  );
}
