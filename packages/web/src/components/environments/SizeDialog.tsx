import { useEnvironmentProviders } from "@loft/client/queries/lists";
import { useResizeCost, useResizeMachine } from "@loft/client/queries/machines";
import { isAwake } from "@loft/client/equipment/machines";
import type { Machine } from "@loft/domain/Machine";
import { CPUS, DISK_GB, MachineSize, MEMORY_MB, sizeOf } from "@loft/domain/Template";
import { FormDialog, STAYS } from "@loft/ui/dialogs";
import { Field } from "@loft/ui/fields";
import { Failed, Note } from "@loft/ui/notes";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

const decodeSize = Schema.decodeUnknownOption(MachineSize);

interface SizeDialogProps {
  readonly name: string;
  readonly machine: Machine;
  readonly onClose: () => void;
}

/** Makes an environment that Loft made larger or smaller, and says before what that costs. */
export function SizeDialog({ name, machine, onClose }: SizeDialogProps) {
  const { environmentId, spec, state } = machine;
  const provider = useEnvironmentProviders().find(({ id }) => id === spec.provider);
  const [shown] = useState(() => sizeOf(spec));
  const [typed, setTyped] = useState({
    cpus: String(shown.cpus),
    memory: String(shown.memoryMb / 1024),
    disk: String(shown.diskGb),
  });
  const size = Option.getOrUndefined(
    decodeSize({
      cpus: Number(typed.cpus),
      memoryMb: Math.round(Number(typed.memory) * 1024),
      diskGb: Number(typed.disk),
    }),
  );
  const isChanged =
    size !== undefined &&
    (size.cpus !== shown.cpus || size.memoryMb !== shown.memoryMb || size.diskGb !== shown.diskGb);
  const cost = useResizeCost(environmentId, isChanged ? size : undefined);
  const resize = useResizeMachine();
  const { resize: parts = [] } = provider?.can ?? {};
  const most = provider?.most ?? {};
  const awake = isAwake(machine);
  const restarts = isChanged && cost.data === "restart";
  // One that has more than is allowed now may keep it.
  const field = (part: keyof typeof typed, limit: number, has: number) => ({
    type: "number",
    required: true,
    max: Math.max(limit, has),
    value: typed[part],
    onChange: ({ target }: { readonly target: { readonly value: string } }) => {
      setTyped((before) => ({ ...before, [part]: target.value }));
    },
  });
  return (
    <FormDialog
      title={`Size of ${name}`}
      action={restarts && awake ? "Save and restart" : "Save"}
      onClose={onClose}
      onSubmit={() => {
        const may = restarts ? "restart" : "live";
        return size === undefined || !isChanged
          ? Effect.void
          : Effect.map(resize.run({ environmentId, size, may }), (paid) =>
              // It costs more than was said here, so nothing was done.
              paid === "restart" && may === "live" ? STAYS : undefined,
            );
      }}
    >
      <div className="grid grid-cols-3 gap-3">
        {parts.includes("cpus") && (
          <Field label="CPU" min={CPUS.min} {...field("cpus", most.cpus ?? CPUS.max, shown.cpus)} />
        )}
        {parts.includes("memoryMb") && (
          <Field
            label="Memory, GB"
            min={MEMORY_MB.min / 1024}
            step={0.25}
            {...field("memory", (most.memoryMb ?? MEMORY_MB.max) / 1024, shown.memoryMb / 1024)}
          />
        )}
        {parts.includes("diskGb") && (
          <Field
            label="Disk, GB"
            hint={state === "archived" ? undefined : "Can only grow."}
            min={state === "archived" ? DISK_GB.min : shown.diskGb}
            {...field("disk", most.diskGb ?? DISK_GB.max, shown.diskGb)}
          />
        )}
      </div>
      <div className="min-h-5">
        {isChanged && cost.error !== null ? (
          <Failed error={cost.error} />
        ) : (
          isChanged &&
          cost.data !== undefined && (
            <Note tone={restarts ? "warning" : "good"}>
              {restarts
                ? awake
                  ? "It restarts, and programs in it stop."
                  : "Programs in it won't continue when it wakes."
                : "Programs in it keep running."}
            </Note>
          )
        )}
      </div>
    </FormDialog>
  );
}
