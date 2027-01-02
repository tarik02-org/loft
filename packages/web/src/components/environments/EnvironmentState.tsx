import { computerState } from "@loft/client/equipment/computers";
import { useNow } from "@loft/ui/useNow";
import { canWake, machineState } from "@loft/client/equipment/machines";
import { useUpdateMachine } from "@loft/client/queries/machines";
import { useEnvironment } from "@loft/client/queries/together";
import type * as Environment from "@loft/domain/Environment";
import type * as Machine from "@loft/domain/Machine";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import { ArchiveIcon, CircleAlertIcon, MoonIcon, SunIcon, UnplugIcon } from "lucide-react";
import type { ReactNode } from "react";

import { passable, WAKE } from "#/components/environments/pastLimit.ts";

/** A sign of what an environment that Loft made does now; its word is said beside it, or in a title. */
export function StateIcon({ machine, className }: { readonly machine: Machine.Machine; readonly className?: string }) {
  const { tone } = machineState(machine);
  if (tone === "moving") {
    return <Spinner size="xs" tone="muted" />;
  }
  const Icon =
    tone === "trouble"
      ? CircleAlertIcon
      : tone === "awake"
        ? SunIcon
        : tone === "away"
          ? UnplugIcon
          : machine.state === "archived"
            ? ArchiveIcon
            : MoonIcon;
  return (
    <Icon aria-hidden className={cn("size-3 shrink-0", tone === "trouble" && "text-warning-foreground", className)} />
  );
}

/**
 * What needs an environment to be asked, or that it sleeps: a look does not wake it, and here is what does. Without
 * `children`, nothing where it can be asked.
 */
export function AsleepNotice({
  environmentId,
  className,
  children = null,
}: {
  readonly environmentId: Environment.EnvironmentId;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  const { name, machine, computer, isTurnedOff, canBeAsked } = useEnvironment(environmentId);
  const update = useUpdateMachine();
  const now = useNow();
  if (isTurnedOff || (!canBeAsked && computer !== undefined)) {
    return (
      <div className={cn("flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground", className)}>
        <UnplugIcon aria-hidden className="size-3 shrink-0" />
        <span>
          {name}: {computer === undefined ? "turned off" : computerState(computer, now).word.toLowerCase()}
        </span>
      </div>
    );
  }
  if (canBeAsked || machine === undefined) {
    return children;
  }
  const { word } = machineState(machine);
  const why = passable(update.error);
  return (
    <div className={cn("flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground", className)}>
      <StateIcon machine={machine} />
      <span>
        {name}: {word.toLowerCase()}
      </span>
      {canWake(machine) && (
        <Button
          size="xs"
          variant="outline"
          disabled={update.isPending}
          onClick={() => {
            const anyway = why === undefined ? {} : { anyway: true as const };
            update.mutate({ environmentId, wanted: "hot", ...anyway }, { failed: SHOWN_HERE });
          }}
        >
          {why === undefined ? "Wake up" : WAKE}
        </Button>
      )}
      {update.error !== null && <span className="text-error-foreground">{why ?? update.error.message}</span>}
    </div>
  );
}
