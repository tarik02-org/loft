import type { EnvironmentId } from "@loft/domain/Environment";
import { scriptCommand, scriptCommandForWindows } from "@loft/domain/ownTls";
import { asking } from "@loft/plugin/client/ask";
import { SHOWN_HERE, UNSAID, usePluginChange } from "@loft/plugin/client/change";
import { useEnvironments } from "@loft/plugin/client/known";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Button } from "@loft/ui/button";
import { ViewDialog } from "@loft/ui/dialogs";
import { Disclosure, DisclosurePanel, DisclosureTrigger } from "@loft/ui/disclosure";
import { Field, FieldGroup, Labeled } from "@loft/ui/fields";
import { Failed, Note, OpenWay } from "@loft/ui/notes";
import { CopyButton } from "@loft/ui/parts";
import { Select } from "@loft/ui/select";
import { Spinner } from "@loft/ui/spinner";
import { useNow } from "@loft/ui/useNow";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";

import { isScriptFailed, PLUGIN, variablesOf } from "../Server.ts";
import type { Folders, Invitation, Server } from "../Server.ts";
import { useServers } from "./useServers.ts";
import type { ServersProps } from "./useServers.ts";

export interface AddServerDialogProps extends ServersProps {
  /** One that is there already, and whose program does not fit any more. */
  readonly renews?: Server;
  readonly onClose: () => void;
}

const ANOTHER = "another";

const Command = ({ text, label = "Copy the command" }: { readonly text: string; readonly label?: string }) => (
  <div className="flex items-start gap-1 rounded-lg border bg-code py-1.5 ps-3 pe-1.5">
    <code className="min-w-0 flex-1 py-1 font-mono text-xs break-all select-all">{text}</code>
    <CopyButton text={text} label={label} size="icon-xs" />
  </div>
);

/**
 * Those that Loft can run the command on by itself, SSH first. A computer with Loft Link is none: nothing may write to its
 * home folder, whatever its rules are, and the program has its place there. A sandbox ends.
 */
const useHosts = () => {
  const usable = useEnvironments().filter(({ isTurnedOff }) => isTurnedOff !== true);
  return (["Ssh", "Local"] as const).flatMap((kind) => usable.filter(({ target }) => target._tag === kind));
};

/** The command that a person runs by themselves. Its word is good for as long as this is asked for. */
function useInvitation({ client }: ServersProps, isWanted: boolean) {
  const { mutate: invite, data, error } = usePluginChange(PLUGIN, () => client.invite());
  const { mutate: uninvite } = usePluginChange(PLUGIN, () => client.uninvite());
  const now = useNow();
  const begin = useEffectEvent(() => {
    invite(undefined, { failed: SHOWN_HERE });
  });
  const end = useEffectEvent(() => {
    // The word runs out by itself soon, and nobody is there to be told.
    uninvite(undefined, { failed: UNSAID });
  });
  useEffect(() => {
    if (!isWanted) {
      return undefined;
    }
    begin();
    return () => {
      end();
    };
  }, [isWanted]);
  const hasRunOut = data !== undefined && data.until <= now;
  return {
    begin: () => invite(undefined, { failed: SHOWN_HERE }),
    invited: hasRunOut ? undefined : data,
    hasRunOut,
    error,
  };
}

/** What Loft does there by itself, once it has looked whether that can be. */
function useAddingOn({ client }: ServersProps, environmentId: EnvironmentId | undefined) {
  const looked = useQuery({
    queryKey: [`${PLUGIN}/missing`, environmentId],
    queryFn: environmentId === undefined ? skipToken : asking(() => client.missing({ environmentId })),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const added = usePluginChange(PLUGIN, (on: { readonly environmentId: EnvironmentId; readonly folders: Folders }) =>
    client.addOn({ ...on, origin: window.location.origin }),
  );
  return { looked, added };
}

const SeeIt = ({ address }: { readonly address: string }) => (
  <a href={address} target="_blank" rel="noreferrer" className="underline underline-offset-2">
    See what it does
  </a>
);

const USUAL_FOLDER = "~/.loft-microsandbox";
const FOLDERS = [
  { id: "all", label: "Folder", hint: "For everything that has no folder of its own below." },
  { id: "sandboxes", label: "Sandboxes", hint: "The disks of those that are awake or stopped. Best on a fast drive." },
  {
    id: "asleep",
    label: "Sleeping sandboxes",
    hint: "Their disks and memory, usually the largest part. On a slow drive, they take longer to wake.",
  },
  { id: "images", label: "Images", hint: "What sandboxes are made from." },
] as const satisfies ReadonlyArray<{ readonly id: keyof Folders; readonly label: string; readonly hint: string }>;

function withFolder(folders: Folders, id: keyof Folders, folder: string): Folders {
  const { [id]: _, ...others } = folders;
  return folder === "" ? others : { ...others, [id]: folder };
}

interface AdvancedProps {
  readonly folders: Folders;
  readonly disabled: boolean;
  readonly onChange: (folders: Folders) => void;
}

/** Where a new server keeps what takes room. What was chosen is in sight while it is folded, too. */
function Advanced({ folders, disabled, onChange }: AdvancedProps) {
  const [isOpen, setIsOpen] = useState(false);
  const chosen = FOLDERS.flatMap(({ id }) => folders[id] ?? []);
  return (
    <div className="min-w-0">
      <Disclosure open={isOpen} onOpenChange={setIsOpen}>
        <DisclosureTrigger className="flex max-w-full items-center gap-1.5 rounded-sm text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm">
          <FoldChevron isOpen={isOpen} className="size-4 shrink-0 text-icon-muted" />
          Advanced
          {!isOpen && chosen.length > 0 && (
            <span className="truncate font-mono text-xs font-normal text-muted-foreground">{chosen.join(", ")}</span>
          )}
        </DisclosureTrigger>
        <DisclosurePanel>
          <div className="grid gap-4 pt-3">
            <p className="text-xs text-pretty text-muted-foreground">
              Full paths of folders on the server. You can't change them later.
            </p>
            {FOLDERS.map(({ id, label, hint }) => (
              <Field
                key={id}
                label={label}
                hint={hint}
                placeholder={id === "all" ? USUAL_FOLDER : (folders.all ?? USUAL_FOLDER)}
                defaultValue={folders[id]}
                disabled={disabled}
                spellCheck={false}
                autoCapitalize="none"
                onChange={({ currentTarget: { value } }) => {
                  onChange(withFolder(folders, id, value.trim()));
                }}
              />
            ))}
            <p className="text-xs text-pretty text-muted-foreground">
              Archives aren't kept on the server. Choose their place in Settings → Storage.
            </p>
          </div>
        </DisclosurePanel>
      </Disclosure>
    </div>
  );
}

interface CommandsProps {
  readonly invited: Invitation;
  readonly renews: Server | undefined;
  readonly folders: Folders;
}

/** Both, or the one for the system that a server has, where that is known. */
function Commands({ invited, renews, folders }: CommandsProps) {
  const variables = variablesOf(folders);
  const { origin } = window.location;
  const { path, windowsPath, pin } = invited;
  const system = renews?.system ?? null;
  return (
    <>
      {pin === null && <OpenWay at={window.location} />}
      {system !== "windows" && (
        <FieldGroup
          label={system === null ? "On Linux or macOS" : "Run this on the server"}
          hint={
            <>
              {renews === undefined
                ? "Run it as the user who will own the sandboxes, not as root. Works for one server, for ten minutes. On a Mac, sandboxes run while you're signed in, and use at most half of its CPU and memory unless you change that."
                : "Run it as the user who owns the sandboxes. Works for ten minutes."}{" "}
              <SeeIt address={path} />
            </>
          }
        >
          <Command text={scriptCommand(origin, { path, pin }, variables)} />
        </FieldGroup>
      )}
      {(system === null || system === "windows") && (
        <FieldGroup
          label={system === null ? "On Windows, in PowerShell" : "Run this in PowerShell"}
          hint={
            <>
              {renews === undefined
                ? "Not as an administrator. Sandboxes run while you're signed in there, and use at most half of its CPU and memory unless you change that."
                : "Not as an administrator. Works for ten minutes."}{" "}
              <SeeIt address={windowsPath} />
            </>
          }
        >
          <Command
            text={scriptCommandForWindows(origin, { path: windowsPath, pin }, variables)}
            label="Copy the command for Windows"
          />
        </FieldGroup>
      )}
    </>
  );
}

/** Adds a server: Loft does it on an environment, or shows the command. It goes on by itself once that has called. */
export function AddServerDialog({ client, renews, onClose }: AddServerDialogProps) {
  const servers = useServers(client);
  const [before] = useState(() => new Set(servers.map(({ providerId }) => providerId)));
  const hosts = useHosts();
  const [chosen, setChosen] = useState<string>(() => (renews === undefined ? hosts[0]?.id : undefined) ?? ANOTHER);
  const host = hosts.find(({ id }) => id === chosen);
  const { begin, invited, hasRunOut, error } = useInvitation({ client }, host === undefined);
  const { looked, added } = useAddingOn({ client }, host?.id);
  const [folders, setFolders] = useState<Folders>({});
  const server = servers.find(({ providerId, state }) => {
    if (state !== "Here") {
      return false;
    }
    if (host !== undefined) {
      return providerId === added.data?.providerId;
    }
    return renews === undefined ? !before.has(providerId) : providerId === renews.providerId;
  });
  if (server !== undefined) {
    return (
      <ViewDialog
        title={`${server.name} is connected`}
        description={
          renews === undefined
            ? "Choose it in a template, then you and your agents can create sandboxes there."
            : "Its sandboxes are available again."
        }
        actions={<Button onClick={onClose}>Done</Button>}
        onClose={onClose}
      >
        {server.problem !== null && <p>{server.problem}</p>}
        {host !== undefined && typeof added.data?.endsWith === "string" && (
          <FieldGroup
            label={`It stops when ${added.data.endsWith} is signed out`}
            hint={`To keep it running, run this on ${host.name}.`}
          >
            <Command text={`sudo loginctl enable-linger ${added.data.endsWith}`} />
          </FieldGroup>
        )}
      </ViewDialog>
    );
  }
  const isAdding = added.isPending || added.data !== undefined;
  const missing = looked.data ?? [];
  return (
    <ViewDialog
      title={renews === undefined ? "Add a microsandbox server" : `Update the program on ${renews.name}`}
      description={
        renews !== undefined
          ? "Everything in its sandboxes keeps running."
          : host === undefined
            ? "It needs Linux with KVM, a Mac with Apple silicon, or Windows 11 with the Windows Hypervisor Platform. Loft doesn't have to be able to reach it."
            : "Loft installs a small program there, without root."
      }
      error={host === undefined ? error : looked.error}
      closing="Close"
      actions={
        host === undefined ? (
          hasRunOut && <Button onClick={begin}>New command</Button>
        ) : (
          <Button
            isBusy={looked.isFetching || isAdding}
            disabled={looked.data === undefined || missing.length > 0}
            onClick={() => {
              added.mutate({ environmentId: host.id, folders }, { failed: SHOWN_HERE });
            }}
          >
            Add
          </Button>
        )
      }
      onClose={onClose}
    >
      {renews === undefined && hosts.length > 0 && (
        <Labeled
          label="Server"
          hint={host !== undefined && `Agents on ${host.name} are the same user and can reach the sandboxes.`}
        >
          <Select<string>
            options={[...hosts.map(({ id, name }) => [id, name] as const), [ANOTHER, "Another server"]]}
            value={chosen}
            disabled={isAdding}
            onChange={(next) => {
              setChosen(next);
              added.reset();
            }}
          />
        </Labeled>
      )}
      {host !== undefined && missing.length > 0 && (
        <Note tone="bad" role="alert">
          Missing on {host.name}: {missing.join(", ")}
        </Note>
      )}
      {host !== undefined && added.error !== null && (
        <>
          <Failed error={added.error} />
          {isScriptFailed(added.error) && added.error.printed !== "" && (
            <pre className="rounded-lg border bg-code px-3 py-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap select-text">
              {added.error.printed}
            </pre>
          )}
        </>
      )}
      {host === undefined && hasRunOut && <p>This command has expired.</p>}
      {host === undefined && invited !== undefined && <Commands invited={invited} renews={renews} folders={folders} />}
      {renews === undefined && <Advanced folders={folders} disabled={isAdding} onChange={setFolders} />}
      {host === undefined && invited !== undefined && (
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Spinner size="xs" tone="muted" />
          Waiting for the server to connect
        </p>
      )}
    </ViewDialog>
  );
}
