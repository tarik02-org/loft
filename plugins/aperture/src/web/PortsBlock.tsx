import type { Project } from "@loft/domain/Project";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { ContextMenu } from "@loft/ui/ContextMenu";
import { copyText } from "@loft/ui/copying";
import { DialogPresence } from "@loft/ui/dialogs";
import { GlanceRow, GlanceRows } from "@loft/ui/glance";
import * as Plural from "@loft/utils/Plural";
import { CopyIcon, GlobeIcon, PlugIcon, UnplugIcon } from "lucide-react";

import { useState } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand";

import { newTabAt } from "../client/addresses.ts";
import { addressOf, mayGo } from "../client/leading.ts";
import type { PortEntry, PortEntryProps } from "../contract/PortEntries.ts";
import type { PortHere, PortsHere } from "../Port.ts";
import { useClosePort, usePorts, useServers } from "./aperture.ts";

interface PortRowProps {
  readonly project: Project;
  readonly at: PortsHere;
  readonly port: PortHere;
  /** Whether it has to be said where it is. */
  readonly isOneOfSeveral: boolean;
  /** What other plugins have to do with it. */
  readonly others: ReadonlyArray<PortEntry>;
  readonly onDo: (entry: PortEntry) => void;
}

/** A port, which a press opens in a browser. */
function PortRow({ project, at, port, isOneOfSeveral, others, onDo }: PortRowProps) {
  const { open } = useTabs();
  const start = useStart();
  const close = useClosePort();
  const { port: number, program, isListening, isOpen, addresses } = port;
  const address = addressOf(at, number);
  const openIt = () => {
    start(open(newTabAt({ url: address })));
  };
  const detail = [...(isListening ? addresses.slice(0, 1) : ["Not listening"]), ...(isOneOfSeveral ? [at.name] : [])];
  return (
    <ContextMenu
      entries={() => [
        { label: "Open in a browser", icon: GlobeIcon, onSelect: openIt },
        {
          label: "Copy address",
          icon: CopyIcon,
          onSelect: () => {
            copyText(address);
          },
        },
        ...others.map((entry) => ({
          label: entry.label,
          icon: entry.icon,
          onSelect: () => {
            onDo(entry);
          },
        })),
        isOpen && {
          label: "Close to browsers",
          icon: UnplugIcon,
          onSelect: () => {
            close.mutate(
              { projectId: project.id, environmentId: at.environmentId, port: number },
              { failed: `Couldn't close port ${number}` },
            );
          },
        },
      ]}
      render={
        <GlanceRow
          icon={<PlugIcon aria-hidden />}
          tip={[address, ...addresses].join("\n")}
          detail={detail.length === 0 ? undefined : detail.join(" · ")}
          onClick={openIt}
        />
      }
    >
      <span className="font-mono text-xs">{number}</span>
      {program !== null && <span className="ms-2">{program}</span>}
    </ContextMenu>
  );
}

interface PortsBlockProps {
  readonly project: Project;
  readonly entries: Pick<StoreApi<ReadonlyArray<PortEntry>>, "getInitialState" | "getState" | "subscribe">;
}

/**
 * Beside a thread, at a glance: the ports that commands of the project listen on, and those that somebody opened. Others
 * of the same machines are behind a row of their own.
 */
export function PortsBlock({ project, entries }: PortsBlockProps) {
  const hasAperture = (useServers()?.length ?? 0) > 0;
  const { ports: all } = usePorts(project.id, { shown: hasAperture });
  const ofPlugins = useStore(entries);
  // Not in the row: that goes as soon as nothing listens there, as while a dev server starts again.
  const [doing, setDoing] = useState<Omit<PortEntryProps, "onClose"> & { readonly Dialog: PortEntry["Dialog"] }>();
  if (!hasAperture) {
    return null;
  }
  const rowsOf = (at: PortsHere, isOpen: boolean) =>
    at.ports
      .filter((port) => mayGo(port) === isOpen)
      .map((port) => (
        <PortRow
          key={`${at.environmentId} ${port.port}`}
          project={project}
          at={at}
          port={port}
          isOneOfSeveral={all.length > 1}
          others={ofPlugins}
          onDo={({ Dialog }) => {
            setDoing({ Dialog, projectId: project.id, environmentId: at.environmentId, port: port.port });
          }}
        />
      ));
  // Where nothing of the project listens, nobody asks for what else is on the machine.
  const others = all.flatMap((at) => {
    const rows = rowsOf(at, false);
    return rows.length === 0 || !at.ports.some(mayGo)
      ? []
      : [
          <GlanceRow
            key={at.environmentId}
            icon={null}
            parts={{ name: `others ${at.name}`, label: `Other ports on ${at.name}`, body: <>{rows}</> }}
            disabled
          >
            {`${Plural.count(rows.length, "more port")} on ${at.name}`}
          </GlanceRow>,
        ];
  });
  const rows = all.flatMap((at) => rowsOf(at, true)).concat(others);
  return (
    <>
      <GlanceRows rows={rows} of="ports" />
      <DialogPresence>
        {doing && (
          <doing.Dialog
            projectId={doing.projectId}
            environmentId={doing.environmentId}
            port={doing.port}
            onClose={() => {
              setDoing(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}
