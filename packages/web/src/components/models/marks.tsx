import type { EngineId } from "@loft/domain/Engine";
import { speedFor } from "@loft/domain/Model";
import type { Model, Speed } from "@loft/domain/Model";
import type { ModelOption } from "@loft/client/choosing/modelOptions";
import { SPEEDS } from "@loft/client/models/efforts";
import { GaugeIcon, ZapIcon } from "lucide-react";
import { Letters, LookOf } from "@loft/ui/MakerMark";
import type { MarkProps } from "@loft/ui/MakerMark";
import { signOf } from "@loft/ui/makerSign";
import { cn } from "@loft/ui/utils";

import { lookedOf } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";
import { useProviderMarks } from "@loft/client/queries/models";
import { useEngineNames } from "@loft/client/queries/engineNames";

export const SpeedMark = ({ speed }: { readonly speed: Speed }) =>
  speed === "normal" ? (
    <GaugeIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
  ) : (
    <span aria-hidden className="inline-flex shrink-0 text-warning-foreground">
      <ZapIcon className="mx-0! size-3.5 fill-current" />
      {speed === "ultrafast" && <ZapIcon className="-ms-1.5! me-0! size-3.5 fill-current" />}
    </span>
  );

export const speedMarks = ({ value, options, usual }: ModelOption<Speed>) => ({
  usual: options.some(({ id, note }) => id === usual && note !== undefined) ? undefined : usual,
  mark: <SpeedMark speed={value ?? "normal"} />,
  markOf: (speed: Speed) => <SpeedMark speed={speed} />,
  noteTitle: options.some(({ note }) => note !== undefined) ? "In / out per 1M tokens" : undefined,
});

export function ProfileSpeed({
  model,
  speed,
}: {
  readonly model: Model | undefined;
  readonly speed: Speed | undefined;
}) {
  const chosen = speedFor(model, speed);
  return chosen === "normal" ? null : (
    <>
      <SpeedMark speed={chosen} />
      <span className="sr-only">{SPEEDS[chosen]}</span>
    </>
  );
}

/** What runs a model: its plugin says how that looks. */
export function EngineMark({ engine, className }: MarkProps & { readonly engine: EngineId }) {
  const { contributed } = usePlugins();
  const nameOf = useEngineNames();
  // An engine has the ID of its plugin.
  const Icon = lookedOf(contributed, "engine").find(({ plugin }) => String(plugin) === engine)?.thing.icon;
  return Icon === undefined ? (
    <Letters {...signOf(nameOf(engine))} className={className} />
  ) : (
    <span aria-hidden className={cn("flex size-4 shrink-0", className)}>
      <Icon className="size-full" />
    </span>
  );
}

interface ProviderMarkProps extends MarkProps {
  readonly provider: string;
  /** In a ring, where it stands beside marks of makers and could be taken for one. */
  readonly isRinged?: boolean;
}

/** Through whom a model is had. */
export function ProviderMark({ provider, isRinged = false, className }: ProviderMarkProps) {
  const { own = null, usual = null } = useProviderMarks().find(({ name }) => String(name) === provider) ?? {};
  const look = <LookOf name={provider} mark={own} usual={usual} className={isRinged ? "size-[70%]" : className} />;
  return isRinged ? (
    <span
      aria-hidden
      className={cn(
        "flex size-4.5 shrink-0 items-center justify-center rounded-full border border-current/40",
        className,
      )}
    >
      {look}
    </span>
  ) : (
    look
  );
}
