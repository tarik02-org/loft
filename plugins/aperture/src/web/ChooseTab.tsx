import type { Project } from "@loft/domain/Project";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { notDone } from "@loft/plugin/client/NotDone";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { ContextMenu, MenuButton } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { RadioRow, Radios } from "@loft/ui/radios";
import { Spinner } from "@loft/ui/spinner";
import { Switch } from "@loft/ui/switch";
import { Waiting } from "@loft/ui/Waiting";
import * as Effect from "effect/Effect";
import { EllipsisIcon, GlobeIcon, LinkIcon, MoonIcon, PlayIcon, PlusIcon, Trash2Icon, UnlinkIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import type { Attachable, Browser, BrowserId, BrowserState } from "../Browser.ts";
import { titleOf } from "../client/pages.ts";
import { STATES } from "../client/states.ts";
import { PLUGIN } from "../mention.ts";
import {
  useAttach,
  useAttachable,
  useBrowsers,
  useCreate,
  usePagesOf,
  useRemove,
  useResume,
  useServerList,
  useStates,
  useSuspend,
} from "./aperture.ts";

/** In place of a tab that waits for what the server says: nothing, or why that did not come. */
export const NotKnown = ({ error }: { readonly error: Error | null }) =>
  error === null ? null : (
    <Centered>
      <p role="alert" className="text-error-foreground">
        {error.message}
      </p>
    </Centered>
  );

interface ChooseTabProps {
  readonly project: Project;
  readonly shown: boolean;
  readonly onChosen: (id: BrowserId) => void;
}

/** The browsers that a conversation has, and ways to one more. */
export function ChooseTab({ project, shown, onChosen }: ChooseTabProps) {
  const goTo = useGoTo();
  const start = useStart();
  const { data: servers, error: serversError } = useServerList();
  const { browsers: all, isKnown, error: browsersError } = useBrowsers();
  const states = useStates(project.id, shown);
  const create = useCreate();
  const [attaching, setAttaching] = useState(false);
  const browsers = all.filter(({ projectId }) => projectId === project.id);
  if (!isKnown || servers === undefined) {
    return <NotKnown error={serversError ?? browsersError} />;
  }
  if (servers.length === 0) {
    return (
      <Centered>
        <p>Browsers need an Aperture server, and none is connected yet.</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            start(goTo.settings(PLUGIN));
          }}
        >
          Add server
        </Button>
      </Centered>
    );
  }
  return (
    <div className="flex size-full flex-col overflow-y-auto overscroll-y-contain bg-background p-6">
      <div className="m-auto grid w-full max-w-md gap-4">
        <div className="flex items-center gap-2">
          <Button
            autoFocus
            size="sm"
            disabled={create.isPending}
            onClick={() => {
              create.mutate(
                { projectId: project.id },
                {
                  failed: SHOWN_HERE,
                  onSuccess: ({ id }) => {
                    onChosen(id);
                  },
                },
              );
            }}
          >
            {create.isPending ? <Spinner size="sm" /> : <PlusIcon />}
            New browser
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setAttaching(true);
            }}
          >
            <LinkIcon />
            Attach a session…
          </Button>
        </div>
        {create.error !== null && <p className="text-sm text-error-foreground">{create.error.message}</p>}
        {browsers.length > 0 && (
          <ul aria-label="Browsers in this thread" className="grid gap-1">
            {browsers.map((browser) => (
              <BrowserRow
                key={browser.id}
                browser={browser}
                state={states.data?.find(({ id }) => id === browser.id)?.state}
                onOpen={() => {
                  onChosen(browser.id);
                }}
              />
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          Agents in this thread use the same browsers. New browsers start empty and signed out, and are deleted with the
          thread.
        </p>
      </div>
      <DialogPresence>
        {attaching ? (
          <AttachDialog
            project={project}
            onAttached={onChosen}
            onClose={() => {
              setAttaching(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </div>
  );
}

export const Centered = ({ children }: { readonly children: ReactNode }) => (
  <div className="flex size-full flex-col items-center justify-center gap-3 bg-background p-8 text-center text-sm text-muted-foreground">
    {children}
  </div>
);

function BrowserRow({
  browser,
  state,
  onOpen,
}: {
  readonly browser: Browser;
  readonly state: BrowserState | undefined;
  readonly onOpen: () => void;
}) {
  const { id, label, isMade, goes } = browser;
  const open = (usePagesOf(id) ?? []).filter((tab) => tab.isOpen);
  const suspend = useSuspend();
  const resume = useResume();
  const remove = useRemove();
  const [removing, setRemoving] = useState(false);
  const pending = suspend.isPending || resume.isPending || remove.isPending;
  const error = suspend.error ?? resume.error ?? remove.error;
  const entries: ReadonlyArray<MenuEntry> = [
    state === "running" && {
      label: "Suspend",
      icon: MoonIcon,
      onSelect: () => {
        suspend.mutate({ id }, { failed: SHOWN_HERE });
      },
    },
    (state === "suspended" || state === "asleep") && {
      label: "Resume",
      icon: PlayIcon,
      onSelect: () => {
        resume.mutate({ id }, { failed: SHOWN_HERE });
      },
    },
    "separator",
    goes
      ? {
          label: "Delete…",
          icon: Trash2Icon,
          destructive: true,
          onSelect: () => {
            setRemoving(true);
          },
        }
      : {
          label: "Detach",
          icon: UnlinkIcon,
          onSelect: () => {
            remove.mutate({ id }, { failed: SHOWN_HERE });
          },
        },
  ];
  return (
    <ContextMenu render={<li className="rounded-lg border bg-card" />} entries={() => entries}>
      <div className="flex items-center gap-1 pe-1.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onOpen}
        >
          <GlobeIcon className="size-4 shrink-0 text-icon-muted" />
          <span className="min-w-0">
            <span className="block truncate font-medium">{label}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {[isMade ? undefined : "Attached", state && STATES[state], open.map(titleOf).join(", ") || undefined]
                .filter((part) => part !== undefined)
                .join(" · ")}
            </span>
          </span>
          {pending && <Spinner size="sm" className="ms-auto shrink-0" />}
        </button>
        {removing ? (
          <>
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => {
                setRemoving(false);
              }}
            >
              Keep
            </Button>
            <Button
              size="xs"
              variant="destructive"
              title="Its profile, sign-ins and files are deleted too"
              onClick={() => {
                remove.mutate({ id }, { failed: SHOWN_HERE });
              }}
            >
              Delete
            </Button>
          </>
        ) : (
          <MenuButton
            entries={entries}
            render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${label}`} />}
          >
            <EllipsisIcon />
          </MenuButton>
        )}
      </div>
      {error !== null && <p className="px-3 pb-2 text-xs text-error-foreground">{error.message}</p>}
    </ContextMenu>
  );
}

interface AttachDialogProps {
  readonly project: Project;
  readonly onAttached: (id: BrowserId) => void;
  readonly onClose: () => void;
}

const idOf = ({ serverId, sessionId }: Attachable) => `${serverId} ${sessionId}`;

function AttachDialog({ project, onAttached, onClose }: AttachDialogProps) {
  const found = useAttachable(project.id, true);
  const attach = useAttach();
  const [chosenId, setChosenId] = useState<string>();
  const chosen = found.data?.find((one) => idOf(one) === chosenId);
  const [goes, setGoes] = useState(false);
  return (
    <FormDialog
      title="Attach a session"
      description="Use an existing Aperture session. Agents in this thread can use every account it is signed in to."
      action="Attach"
      onClose={onClose}
      onSubmit={() => {
        if (chosen === undefined) {
          return notDone("Choose a session first");
        }
        const { serverId, sessionId } = chosen;
        return Effect.map(attach.run({ projectId: project.id, serverId, sessionId, goes }), ({ id }) => {
          onAttached(id);
        });
      }}
    >
      {found.error !== null ? (
        <p className="text-error-foreground">{found.error.message}</p>
      ) : found.data === undefined ? (
        <Waiting className="h-24">Loading sessions…</Waiting>
      ) : found.data.length === 0 ? (
        <p className="text-muted-foreground">No other sessions are available with this token.</p>
      ) : (
        <Radios label="Session" value={chosenId} onChange={setChosenId} className="grid max-h-72 gap-1 overflow-y-auto">
          {found.data.map((session) => (
            <RadioRow
              key={idOf(session)}
              id={idOf(session)}
              className="flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-checked:border-primary/50 aria-checked:bg-primary/10"
            >
              <span className="min-w-0 flex-1 truncate">{session.label}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{STATES[session.state]}</span>
            </RadioRow>
          ))}
        </Radios>
      )}
      <div className="flex items-center gap-2 text-sm">
        <Switch checked={goes} onCheckedChange={setGoes} aria-label="Delete it with this thread" />
        <span aria-hidden>Delete it with this thread</span>
      </div>
    </FormDialog>
  );
}
