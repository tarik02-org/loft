import { usePluginChange } from "@loft/plugin/client/change";
import { CPUS, DISK_GB, MEMORY_MB } from "@loft/domain/Template";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, FieldGroup, text } from "@loft/ui/fields";
import type { ReactNode } from "react";

import { PLUGIN } from "../Server.ts";
import type { Server } from "../Server.ts";
import type { ServersProps } from "./useServers.ts";

export interface LimitsDialogProps extends ServersProps {
  readonly server: Server;
  readonly onClose: () => void;
}

const Row = ({ children }: { readonly children: ReactNode }) => (
  <div className="grid grid-cols-3 gap-3">{children}</div>
);

/** Its name is in the way where there is nothing else. */
const Each = ({ isNamed, children }: { readonly isNamed: boolean; readonly children: ReactNode }) =>
  isNamed ? (
    <FieldGroup label="Each sandbox" hint="Those that have more keep it.">
      <Row>{children}</Row>
    </FieldGroup>
  ) : (
    <Row>{children}</Row>
  );

/** What a field has, if anything. */
const numberIn = (form: FormData, name: string, times = 1) => {
  const typed = text(form, name);
  return typed === "" ? undefined : Math.round(Number(typed) * times);
};

const gigabytes = (memoryMb: number | null | undefined) =>
  typeof memoryMb === "number" ? Number((memoryMb / 1024).toFixed(2)) : undefined;

/** The most that one sandbox on a server may have, and all of them together where somebody works at it. */
export function LimitsDialog({ client, server: { providerId, name, most, together }, onClose }: LimitsDialogProps) {
  const limit = usePluginChange([PLUGIN, "environment-providers"], (change: Parameters<typeof client.limit>[0]) =>
    client.limit(change),
  );
  return (
    <FormDialog
      title={`Limits on ${name}`}
      description={
        together === null
          ? "The most each sandbox may have. Those that have more keep it."
          : "What sandboxes may have of this computer. The rest stays free for you."
      }
      onClose={onClose}
      onSubmit={(form) => {
        const [cpus, memoryMb, diskGb] = [
          numberIn(form, "cpus"),
          numberIn(form, "memory", 1024),
          numberIn(form, "disk"),
        ];
        return limit.run({
          providerId,
          most: {
            ...(cpus === undefined ? {} : { cpus }),
            ...(memoryMb === undefined ? {} : { memoryMb }),
            ...(diskGb === undefined ? {} : { diskGb }),
          },
          together:
            together === null
              ? null
              : {
                  cpus: numberIn(form, "together-cpus") ?? null,
                  memoryMb: numberIn(form, "together-memory", 1024) ?? null,
                  diskGb: numberIn(form, "together-disk") ?? null,
                },
        });
      }}
    >
      {together !== null && (
        <FieldGroup
          label="All sandboxes together"
          hint="CPU and memory count for those that are awake. If there isn't enough left, no other one wakes up. Those that are awake stay awake."
        >
          <Row>
            <Field
              label="CPU"
              name="together-cpus"
              type="number"
              min={1}
              max={CPUS.max}
              placeholder={`${together.usual.cpus ?? "All"}`}
              defaultValue={together.said.cpus ?? undefined}
            />
            <Field
              label="Memory, GB"
              name="together-memory"
              type="number"
              min={1}
              max={MEMORY_MB.max / 1024}
              step={0.25}
              placeholder={`${gigabytes(together.usual.memoryMb) ?? "All"}`}
              defaultValue={gigabytes(together.said.memoryMb)}
            />
            <Field
              label="Disk, GB"
              name="together-disk"
              type="number"
              min={1}
              placeholder={`${together.usual.diskGb ?? "Any"}`}
              defaultValue={together.said.diskGb ?? undefined}
            />
          </Row>
        </FieldGroup>
      )}
      <Each isNamed={together !== null}>
        <Field label="CPU" name="cpus" type="number" {...CPUS} placeholder="All" defaultValue={most.cpus} />
        <Field
          label="Memory, GB"
          name="memory"
          type="number"
          min={MEMORY_MB.min / 1024}
          max={MEMORY_MB.max / 1024}
          step={0.25}
          placeholder="All"
          defaultValue={most.memoryMb === undefined ? undefined : most.memoryMb / 1024}
        />
        <Field label="Disk, GB" name="disk" type="number" {...DISK_GB} placeholder="Any" defaultValue={most.diskGb} />
      </Each>
    </FormDialog>
  );
}
