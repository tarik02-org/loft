import { useShownZone } from "@loft/client/finding/shownZone";
import { isShownIn } from "@loft/client/projects/zoneOfPlace";
import { useUnreachableHosts } from "@loft/client/queries/environments";
import { useComputers, useEnvironments, useMachines } from "@loft/client/queries/lists";
import { useOfWork } from "@loft/client/queries/together";
import type { ReactNode } from "react";

import type { AppRow } from "#/components/frame/appRows.ts";
import { isStuck, usesUnreachable } from "#/components/frame/indicators.ts";
import type { Dot } from "#/components/frame/indicators.ts";
import { WaitingIn, waitingWords } from "#/components/frame/RowLink.tsx";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";

export function Attention({ tone }: { readonly tone: Dot | undefined }) {
  return tone === undefined ? null : (
    <span
      className={
        tone === "error" ? "size-2 shrink-0 rounded-full bg-destructive" : "size-2 shrink-0 rounded-full bg-warning"
      }
    >
      <span className="sr-only">{tone === "error" ? ". Not working" : ". Needs your attention"}</span>
    </span>
  );
}

export function SandboxMark() {
  const zone = useShownZone();
  const machines = useMachines();
  const environments = useEnvironments();
  const failed = machines.some(
    (machine) =>
      isStuck(machine) && environments.some(({ id, zones }) => id === machine.environmentId && isShownIn(zone, zones)),
  );
  return <Attention tone={failed ? "error" : undefined} />;
}

export function EnvironmentMark() {
  const zone = useShownZone();
  const environments = useEnvironments();
  const computers = useComputers();
  const unreachable = useUnreachableHosts();
  const down = new Set(
    computers.filter((one) => one.state !== "Connected" || one.trouble !== null).map((one) => one.environmentId),
  );
  for (const { id, target, isTurnedOff } of environments) {
    if (target._tag === "Ssh" && isTurnedOff !== true && unreachable.includes(id)) {
      down.add(id);
    }
  }

  const failed = useOfWork((work) => usesUnreachable(work, environments, down, zone?.id));
  return <Attention tone={failed ? "error" : undefined} />;
}

export function Indicators({ rows }: { readonly rows: ReadonlyArray<AppRow> }) {
  return (
    <WaitingIn rows={rows}>
      {(count) => (
        <>
          {rows.map(({ Mark, plugin, id }): ReactNode =>
            Mark === undefined ? null : plugin === undefined ? (
              <Mark key={id} />
            ) : (
              <PluginBoundary key={id} plugin={plugin} instead={null}>
                <Mark />
              </PluginBoundary>
            ),
          )}
          {count !== undefined && count > 0 && (
            <>
              <span aria-hidden className="shrink-0 text-xs font-semibold text-warning-foreground tabular-nums">
                {count}
              </span>
              <span className="sr-only">{waitingWords(count)}</span>
            </>
          )}
        </>
      )}
    </WaitingIn>
  );
}
