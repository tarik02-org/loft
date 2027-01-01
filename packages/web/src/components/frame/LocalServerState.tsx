import type { ShellLocalServer } from "@loft/domain/Shell";
import { cn } from "@loft/ui/utils";

type State = ShellLocalServer["state"];

const LABEL = {
  running: "Running",
  stopped: "Stopped",
  starting: "Starting…",
  failing: "Not running",
  none: "Not installed",
};

export function LocalServerDot({ state }: { readonly state: State }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        state === "running" ? "bg-success" : state === "failing" ? "bg-destructive" : "bg-muted-foreground/60",
      )}
    />
  );
}

export function LocalServerState({ state }: { readonly state: State }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <LocalServerDot state={state} />
      {LABEL[state]}
    </span>
  );
}
