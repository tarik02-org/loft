import type { Computer } from "@loft/domain/Computer";
import type { Environment } from "@loft/domain/Environment";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { VitalsDetails } from "@loft/plugin/kit/Vitals";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence, FORM_WIDTH, ViewDialog } from "@loft/ui/dialogs";
import { State } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useNow } from "@loft/ui/useNow";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { ComputerUpdate } from "#/components/environments/ComputerUpdate.tsx";
import { useThisComputer } from "#/components/environments/useThisComputer.ts";
import { host } from "#/host/here.ts";
import { computerState, describeComputer } from "@loft/client/equipment/computers";
import { usePauseComputer, useRunningIn } from "@loft/client/queries/computers";

const GROUPS = [
  ["write", "Read and write"],
  ["read", "Read only"],
  ["none", "No access"],
] as const;
const NETWORK = { off: "Off", list: "Only these sites", on: "Everything except the computer's own network" } as const;

const Quiet = ({ children }: { readonly children: string }) => (
  <span className="text-xs text-muted-foreground">{children}</span>
);

/** Somebody's own computer: what runs there, and what its person lets agents see. */
export function ComputerDialog({
  environment: { id, name },
  computer,
  onClose,
}: {
  readonly environment: Environment;
  readonly computer: Computer;
  readonly onClose: () => void;
}) {
  const now = useNow();
  const isHere = useThisComputer()?.key === computer.key;
  const navigate = useNavigate();
  const running = useRunningIn(id);
  const say = usePauseComputer();
  const [stopping, setStopping] = useState(false);
  const { state, paused, rules } = computer;
  const { word, tone } = computerState(computer, now);
  const isThere = state === "Connected";
  const programs = running.data ?? [];
  const tell = (wanted: "pause" | "resume") => () => {
    say.mutate({ environmentId: id, word: wanted }, { failed: SHOWN_HERE });
  };
  return (
    <>
      <ViewDialog
        width={FORM_WIDTH}
        title={name}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <State tone={tone}>{word}</State>
            {describeComputer(computer)}
          </span>
        }
        error={say.error ?? running.error}
        closing="Close"
        actions={
          isThere && (
            <>
              {programs.length > 0 && (
                <Button
                  variant="destructive-outline"
                  onClick={() => {
                    setStopping(true);
                  }}
                >
                  Stop everything…
                </Button>
              )}
              {paused !== "here" && (
                <Button
                  variant={paused === null ? "outline" : "default"}
                  disabled={say.isPending}
                  onClick={tell(paused === null ? "pause" : "resume")}
                >
                  {paused === null ? "Pause" : "Resume"}
                </Button>
              )}
            </>
          )
        }
        onClose={onClose}
      >
        <VitalsDetails of={id} />
        <ComputerUpdate computer={computer} />
        {programs.length > 0 && (
          <SettingsSection id="running" title={isThere ? "Running now" : "Running when it was last online"}>
            {programs.map(({ terminalId, title, thread }) => (
              <SettingsRow
                key={terminalId}
                id={null}
                title={title}
                description={thread === null ? "Someone's terminal" : `For “${thread.title}”`}
                onOpen={
                  thread === null
                    ? undefined
                    : () => {
                        void navigate({
                          to: "/threads/$threadId",
                          params: { threadId: thread.id },
                          search: { settings: undefined, row: undefined },
                        });
                      }
                }
              />
            ))}
          </SettingsSection>
        )}
        {rules !== null && (
          <SettingsSection
            id="rules"
            title="What agents can access"
            {...(isHere
              ? {
                  action: (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        host.computer?.choose(null);
                      }}
                    >
                      Change…
                    </Button>
                  ),
                }
              : { description: "Change this on the computer itself." })}
          >
            {GROUPS.map(([access, title]) => {
              const paths = rules.folders.flatMap((one) => (one.access === access ? [one.path] : []));
              return (
                paths.length > 0 && (
                  <SettingsRow
                    key={access}
                    id={null}
                    title={title}
                    description={
                      <span className="grid gap-0.5 font-mono break-all">
                        {paths.map((path) => (
                          <span key={path}>{path}</span>
                        ))}
                      </span>
                    }
                  />
                )
              );
            })}
            {rules.folders.length === 0 && <SettingsRow id={null} title="No folders yet" />}
            <SettingsRow
              id={null}
              title="Network"
              {...(rules.network === "list" ? { description: rules.sites.join(", ") } : {})}
              state={<Quiet>{NETWORK[rules.network]}</Quiet>}
            />
          </SettingsSection>
        )}
      </ViewDialog>
      <DialogPresence>
        {stopping ? (
          <ConfirmDialog
            title="Stop everything?"
            description={`${programs.length === 1 ? "The running command stops" : `${programs.length} commands stop`}, and agents can't start new ones until you resume.`}
            action="Stop"
            onConfirm={() => say.mutateAsync({ environmentId: id, word: "stop" })}
            onClose={() => {
              setStopping(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}
