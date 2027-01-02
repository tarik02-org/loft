import type { ConnectionFact, ConnectionState, ConnectionStatus as Status } from "@loft/domain/ConnectionStatus";
import * as Elapsed from "@loft/utils/Elapsed";
import { wakeTime } from "@loft/utils/wallClock";
import type { ReactNode } from "react";

import { ViewDialog } from "#/base/dialogs.tsx";
import { Note, State } from "#/base/notes.tsx";
import { ElapsedTime } from "#/base/parts.tsx";
import { exactly } from "#/page/dayTime.ts";
import { Tip } from "#/base/Tip.tsx";
import { cn } from "#/base/utils.ts";
import { useNow } from "#/page/useNow.ts";

const MINUTE = 60_000;
/** Below this part of what there is, little is left. */
const LITTLE = 0.1;
const amount = new Intl.NumberFormat();

/** By the second in the first minute, and then as short as it can be told. */
const passed = (milliseconds: number): string =>
  milliseconds < MINUTE ? Elapsed.bySecond(milliseconds) : Elapsed.since(0, milliseconds);
/** To the minute that it is over by. */
const endOf = (at: number, now: number): string => wakeTime(Math.ceil(at / MINUTE) * MINUTE, now);

/** How a connection does, in a word or two at the right of its row; nothing while all is well. */
export function ConnectionMark({ state }: { readonly state: ConnectionState }) {
  const now = useNow();
  switch (state._tag) {
    case "Well":
      return null;
    case "Off":
      return <State tone="quiet">Turned off</State>;
    case "Busy":
      return <State tone="quiet">{state.says}</State>;
    case "Waits":
      return state.until <= now ? null : (
        <State tone="warning">
          {state.says} until {endOf(state.until, now)}
        </State>
      );
    case "Broken":
      return <State tone="warning">{state.says}</State>;
  }
}

/** How much is left, as a bar. */
function Left({ name, left, most }: { readonly name: string; readonly left: number; readonly most: number }) {
  const part = most > 0 ? Math.min(1, left / most) : 0;
  return (
    <span
      role="meter"
      aria-label={name}
      aria-valuemin={0}
      aria-valuemax={most}
      aria-valuenow={left}
      className="h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-muted max-sm:w-full"
    >
      <span
        className={cn("block h-full rounded-full", part < LITTLE ? "bg-warning" : "bg-success")}
        style={{ width: `${part * 100}%` }}
      />
    </span>
  );
}

function Value({ name, value }: ConnectionFact) {
  const now = useNow();
  switch (value._tag) {
    case "Text":
      return value.since === null ? (
        value.text
      ) : (
        <span>
          {value.text} for <ElapsedTime since={value.since} format={passed} />
        </span>
      );
    case "Time":
      return value.what === null ? (
        <Tip says={exactly(value.at)}>
          <span>
            <ElapsedTime since={value.at} format={passed} /> ago
          </span>
        </Tip>
      ) : (
        <span>
          {value.what.replace(/\.$/, "")}, {wakeTime(value.at, now)}
          {value.until !== null && `, back after ${Elapsed.exactly(value.until - value.at)}`}
        </span>
      );
    case "Amount": {
      const { most, resetsAt } = value;
      const isReset = resetsAt !== null && resetsAt <= now;
      const left = isReset ? most : value.left;
      return (
        <>
          <Left name={name} left={left} most={most} />
          {/* So wide that the bars of several begin at one place. */}
          <span className="text-end tabular-nums sm:min-w-60">
            {amount.format(left)} of {amount.format(most)} left
            {resetsAt !== null && !isReset && ` · resets ${endOf(resetsAt, now)}`}
          </span>
        </>
      );
    }
  }
}

/** What the service of a connection knows of it. */
export const ConnectionStatus = ({ status: { state, facts } }: { readonly status: Status }) =>
  (state._tag !== "Well" || facts.length > 0) && (
    <section aria-label="Status" className="grid gap-2">
      <h3 className="font-medium">Status</h3>
      <div className="rounded-xl border border-border/60 bg-card shadow-xs/5 *:px-3 *:py-2.5 *:not-first:border-t *:not-first:border-border/50">
        {state._tag === "Broken" ? (
          <div>
            <Note tone="warning">{state.why ?? state.says}</Note>
          </div>
        ) : (
          <div className="empty:hidden">
            <ConnectionMark state={state} />
          </div>
        )}
        {facts.map((fact) => (
          <div key={fact.name} className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="flex-1 font-medium">{fact.name}</span>
            <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs wrap-anywhere text-muted-foreground">
              <Value {...fact} />
            </span>
          </div>
        ))}
      </div>
    </section>
  );

interface ConnectionDialogProps {
  readonly title: string;
  /** What tells it from others, as in its row. */
  readonly detail?: string | undefined;
  readonly status: Status;
  /** What else there is to see of it. */
  readonly children?: ReactNode;
  /** What can be done about how it is. */
  readonly actions?: ReactNode;
  readonly onClose: () => void;
}

/** A connection, opened. */
export const ConnectionDialog = ({ title, detail, status, children, actions, onClose }: ConnectionDialogProps) => (
  <ViewDialog
    title={title}
    description={detail}
    width="sm:max-w-xl"
    // There is no footer without any.
    actions={actions === false ? undefined : actions}
    onClose={onClose}
  >
    <ConnectionStatus status={status} />
    {children}
  </ViewDialog>
);
