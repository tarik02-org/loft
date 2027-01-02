import { usePluginChange } from "@loft/plugin/client/change";
import { marksOf, ROOM_GB, USUAL_ROOM } from "@loft/domain/Room";
import { CPUS, DISK_GB, MEMORY_MB } from "@loft/domain/Template";
import { VitalsContext } from "@loft/plugin/kit/Vitals";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, FieldGroup, SwitchField, text } from "@loft/ui/fields";
import { cn } from "@loft/ui/utils";
import { useContext, useState } from "react";
import type { ReactNode } from "react";

import { AWAKE, PLUGIN } from "../Server.ts";
import type { Server } from "../Server.ts";
import type { ServersProps } from "./useServers.ts";

export interface LimitsDialogProps extends ServersProps {
  readonly server: Server;
  readonly onClose: () => void;
}

const GB = 1024 ** 3;

const OF_SERVER =
  "Only those that are awake count. Agents wait until there is room. You can go past the number of sandboxes and the default for memory, but not past CPU or memory that you enter.";
const OF_COMPUTER =
  "Only those that are awake count, except for the disk. Agents wait until there is room. You can go past the number of sandboxes, but not past the rest.";

const Row = ({ children }: { readonly children: ReactNode }) => (
  <div className="grid grid-cols-3 gap-3">{children}</div>
);

/** What a field has, if anything. */
const numberIn = (form: FormData, name: string, times = 1) => {
  const typed = text(form, name);
  return typed === "" ? undefined : Math.round(Number(typed) * times);
};

const gigabytes = (memoryMb: number | null | undefined) =>
  typeof memoryMb === "number" ? Number((memoryMb / 1024).toFixed(2)) : undefined;

/** The most that sandboxes on a server may have, and how much of its disk they leave free. */
export function LimitsDialog({ client, server, onClose }: LimitsDialogProps) {
  const { providerId, name, most, together, room } = server;
  const [keepsRoom, setKeepsRoom] = useState(room.isKept);
  const [below, setBelow] = useState(room.belowGb);
  // The last one is that of the sandboxes.
  const disk = useContext(VitalsContext).get(providerId)?.vitals.disks.at(-1);
  const usual = disk === undefined ? undefined : marksOf({ belowGb: below, untilGb: null }, disk.size);
  const limit = usePluginChange([PLUGIN, "environment-providers"], (change: Parameters<typeof client.limit>[0]) =>
    client.limit(change),
  );
  return (
    <FormDialog
      title={`Limits on ${name}`}
      {...(together?.isComputer !== true
        ? {}
        : { description: "What sandboxes may have of this computer. The rest stays free for you." })}
      onClose={onClose}
      onSubmit={(form) => {
        const [cpus, memoryMb, diskGb] = [
          numberIn(form, "cpus"),
          numberIn(form, "memory", 1024),
          numberIn(form, "disk"),
        ];
        return limit.run({
          providerId,
          room: {
            isKept: keepsRoom,
            // While it is off they are not in sight, and stay what they were.
            belowGb: keepsRoom ? (numberIn(form, "room-below") ?? null) : room.belowGb,
            untilGb: keepsRoom ? (numberIn(form, "room-until") ?? null) : room.untilGb,
          },
          most: {
            ...(cpus === undefined ? {} : { cpus }),
            ...(memoryMb === undefined ? {} : { memoryMb }),
            ...(diskGb === undefined ? {} : { diskGb }),
          },
          together:
            together === null
              ? null
              : {
                  awake: numberIn(form, "together-awake") ?? null,
                  cpus: numberIn(form, "together-cpus") ?? null,
                  memoryMb: numberIn(form, "together-memory", 1024) ?? null,
                  diskGb: numberIn(form, "together-disk") ?? null,
                },
        });
      }}
    >
      {together !== null && (
        <FieldGroup label="All sandboxes together" hint={together.isComputer ? OF_COMPUTER : OF_SERVER}>
          <div className={cn("grid gap-3", together.isComputer ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
            <Field
              label="Sandboxes"
              name="together-awake"
              type="number"
              {...AWAKE}
              placeholder="Any"
              defaultValue={together.said.awake ?? undefined}
            />
            <Field
              label="CPU"
              name="together-cpus"
              type="number"
              min={1}
              placeholder={`${together.usual.cpus ?? "Any"}`}
              defaultValue={together.said.cpus ?? undefined}
            />
            <Field
              label="Memory, GB"
              name="together-memory"
              type="number"
              min={1}
              step={0.25}
              placeholder={`${gigabytes(together.usual.memoryMb) ?? "Any"}`}
              defaultValue={gigabytes(together.said.memoryMb)}
            />
            {together.isComputer && (
              <Field
                label="Disk, GB"
                name="together-disk"
                type="number"
                min={1}
                placeholder="Any"
                defaultValue={together.said.diskGb ?? undefined}
              />
            )}
          </div>
        </FieldGroup>
      )}
      <FieldGroup label="Each sandbox" hint="Those that have more keep it.">
        <Row>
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
        </Row>
      </FieldGroup>
      <SwitchField
        label="Archive sandboxes before the disk is full"
        hint="Loft archives those that are asleep, the longest unused first. Those that you keep for good, or that are needed soon, stay."
        checked={keepsRoom}
        onChange={setKeepsRoom}
      />
      {keepsRoom && (
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Start below, GB free"
            name="room-below"
            type="number"
            {...ROOM_GB}
            placeholder={disk === undefined ? "Automatic" : `${marksOf(USUAL_ROOM, disk.size).below / GB}`}
            defaultValue={below ?? undefined}
            onChange={({ currentTarget: { value } }) => {
              setBelow(value === "" ? null : Number(value));
            }}
          />
          <Field
            label="Stop at, GB free"
            name="room-until"
            type="number"
            {...ROOM_GB}
            min={usual === undefined ? ROOM_GB.min : usual.below / GB + 1}
            placeholder={usual === undefined ? "Automatic" : `${usual.until / GB}`}
            defaultValue={room.untilGb ?? undefined}
          />
        </div>
      )}
    </FormDialog>
  );
}
