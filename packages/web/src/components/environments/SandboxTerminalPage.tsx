import { describeMachine, machineState, waysWith } from "@loft/client/equipment/machines";
import { useEnvironments, useMachines } from "@loft/client/queries/lists";
import { useCloseAloneShell, useOpenAloneShell } from "@loft/client/queries/terminals";
import type { EnvironmentId } from "@loft/domain/Environment";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { Failed } from "@loft/ui/notes";
import { besideButtons } from "@loft/ui/titleBar";
import { useNow } from "@loft/ui/useNow";
import { Waiting } from "@loft/ui/Waiting";
import { useNavigate } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import { ArrowLeftIcon, RotateCwIcon, SquareTerminalIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from "react";

import { AsleepNotice } from "#/components/environments/EnvironmentState.tsx";
import { Missing } from "#/components/frame/PageTrouble.tsx";

// The terminal is large, and most visits open no terminal.
const TerminalView = lazy(() =>
  import("#/components/dock/TerminalView.tsx").then((module) => ({ default: module.TerminalView })),
);

interface SandboxTerminalPageProps {
  readonly environmentId: EnvironmentId;
}

/** A terminal page of its own for a sandbox that belongs to no project. */
export function SandboxTerminalPage({ environmentId }: SandboxTerminalPageProps) {
  const environment = useEnvironments().find(({ id }) => id === environmentId);
  const machine = useMachines().find((one) => one.environmentId === environmentId);
  const navigate = useNavigate();
  const now = useNow();
  const open = useOpenAloneShell();
  const close = useCloseAloneShell();
  const [hasEnded, setHasEnded] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const started = useRef<EnvironmentId>(undefined);
  const canOpen = environment !== undefined && (machine === undefined || waysWith(machine, now).canTerminal);
  const start = useEffectEvent(() => {
    setHasEnded(false);
    open.mutate(environmentId, { failed: SHOWN_HERE });
  });
  useEffect(() => {
    if (!canOpen || started.current === environmentId) {
      return;
    }
    started.current = environmentId;
    start();
  }, [canOpen, environmentId]);
  if (environment === undefined) {
    return <Missing />;
  }
  const terminalId = open.data;
  const moving = machine === undefined ? undefined : machineState(machine);
  const goBack = (replace = false) => {
    void navigate({ to: "/sandboxes", replace });
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header
        ref={besideButtons}
        className="flex min-h-(--strip-height) shrink-0 items-center gap-2 border-b pt-(--room-above) ps-[max(--spacing(4),var(--room-start,0px)+--spacing(1))] pe-[calc(--spacing(3)+var(--room-end,0px))] md:min-h-12 md:ps-[max(--spacing(2),var(--room-start,0px)+--spacing(1))]"
      >
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label="Back to sandboxes"
          className="max-md:hidden"
          onClick={() => {
            goBack();
          }}
        >
          <ArrowLeftIcon />
        </Button>
        <SquareTerminalIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium max-md:text-base max-md:font-semibold">
          {environment.name}
        </h1>
        {terminalId !== undefined && hasEnded && (
          <Button size="xs" variant="outline" isBusy={open.isPending} onClick={start}>
            <RotateCwIcon />
            Start again
          </Button>
        )}
        {terminalId !== undefined && !hasEnded && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setIsAsking(true);
            }}
          >
            End
          </Button>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col bg-(--terminal-background) px-3 pt-1 pb-2">
        <AsleepNotice environmentId={environmentId} className="shrink-0 py-1.5" />
        {terminalId !== undefined ? (
          <Suspense fallback={<Waiting className="flex-1" />}>
            <TerminalView
              key={terminalId}
              terminalId={terminalId}
              onEnd={() => {
                setHasEnded(true);
              }}
            />
          </Suspense>
        ) : open.error !== null && !open.isPending ? (
          <div className="m-auto grid justify-items-center gap-3">
            <Failed error={open.error} />
            <Button variant="outline" onClick={start}>
              Try again
            </Button>
          </div>
        ) : !canOpen && machine !== undefined ? (
          <div className="m-auto grid justify-items-center gap-3 text-center">
            <p className="text-sm text-muted-foreground">
              {describeMachine(machine, now) || `${environment.name} is ${machineState(machine).word.toLowerCase()}.`}
            </p>
            <Button
              variant="outline"
              onClick={() => {
                goBack(true);
              }}
            >
              Back to sandboxes
            </Button>
          </div>
        ) : (
          <div className="m-auto grid justify-items-center gap-2">
            <Waiting />
            {moving?.tone === "moving" && <p className="text-sm text-muted-foreground">{moving.word}</p>}
          </div>
        )}
      </div>
      <DialogPresence>
        {isAsking && !hasEnded ? (
          <ConfirmDialog
            title="End the shell?"
            description={`It's still running in ${environment.name}.`}
            action="End"
            onConfirm={() =>
              Effect.map(close.run(environmentId), () => {
                goBack(true);
              })
            }
            onClose={() => {
              setIsAsking(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </div>
  );
}
