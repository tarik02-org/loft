import { useSessionSnapshot } from "@aperture-browser/session-react";
import type { ProjectId } from "@loft/domain/Project";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { Input } from "@loft/ui/input";
import { Note } from "@loft/ui/notes";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { ServerIcon } from "lucide-react";
import { useState } from "react";
import type { SyntheticEvent } from "react";

import { whoSees } from "../Browser.ts";
import type { BrowserId } from "../Browser.ts";
import { addressOf, ledPage, mayGo } from "../client/leading.ts";
import { isOwnName, isNobodys, readAddress, isPortNumber } from "../Port.ts";
import type { PortHere, PortsHere } from "../Port.ts";
import { useTab } from "./TabContext.ts";
import { useBrowsers, useClosePort, useLead, useOpenPort, usePorts, useSeenBy, useUnlead } from "./aperture.ts";

/** Beside the address: whose port the page is, where that is not what its name says. */
export function PortsButton() {
  const { id, tab } = useTab();
  const { targets } = useSessionSnapshot();
  const projectId = useBrowsers().browsers.find((one) => one.id === id)?.projectId;
  const { ports: all } = usePorts(projectId);
  const led = ledPage(targets.find((one) => one.tab === tab)?.url ?? "", all);
  if (led === undefined || projectId === undefined) {
    return null;
  }
  return (
    <Popover>
      <PopoverTrigger
        render={<Button size="xs" variant="ghost-muted" className="shrink-0" aria-label={`Ports of ${led.at.name}`} />}
      >
        <ServerIcon />
        <span className="text-xs">{led.isReplaced ? `${led.at.name}:${led.number}` : led.at.name}</span>
      </PopoverTrigger>
      <PopoverPopup align="end" width="md">
        <OpenPorts projectId={projectId} browserId={id} at={led.at} />
      </PopoverPopup>
    </Popover>
  );
}

interface OpenPortsProps {
  readonly projectId: ProjectId;
  readonly browserId: BrowserId;
  readonly at: PortsHere;
}

/** What browsers of the project reach on an environment, under which addresses, and who sees it. */
function OpenPorts({ projectId, browserId, at }: OpenPortsProps) {
  const open = useOpenPort();
  const place = { projectId, environmentId: at.environmentId };
  const [text, setText] = useState("");
  const wanted = /^\d{1,5}$/.test(text) ? Number(text) : undefined;
  const port = isPortNumber(wanted) ? wanted : undefined;
  const add = (event: SyntheticEvent) => {
    event.preventDefault();
    if (port !== undefined) {
      open.mutate(
        { ...place, port },
        {
          failed: SHOWN_HERE,
          onSuccess: () => {
            setText("");
          },
        },
      );
    }
  };
  return (
    <div className="grid gap-3 text-sm">
      {at.ports.filter(mayGo).map((one) => (
        <OpenPort key={one.port} place={place} at={at} port={one} />
      ))}
      <form className="flex gap-2" onSubmit={add}>
        <Input
          size="sm"
          inputMode="numeric"
          aria-label="Port"
          placeholder="Port"
          value={text}
          onChange={({ currentTarget }) => {
            setText(currentTarget.value);
          }}
        />
        <Button type="submit" size="sm" variant="outline" disabled={port === undefined || open.isPending}>
          Open
        </Button>
      </form>
      {open.error !== null && <Note tone="bad">{open.error.message}</Note>}
      <SeenBy id={browserId} />
    </div>
  );
}

interface OpenPortProps {
  readonly place: Pick<OpenPortsProps, "projectId"> & Pick<PortsHere, "environmentId">;
  readonly at: PortsHere;
  readonly port: PortHere;
}

function OpenPort({ place, at, port: { port, program, isOpen, addresses } }: OpenPortProps) {
  const close = useClosePort();
  const lead = useLead();
  const unlead = useUnlead();
  const [text, setText] = useState("");
  const parts = readAddress(text);
  const isNew = parts !== undefined && !isOwnName(parts.name);
  const isHarmless = parts !== undefined && isNobodys(parts.name);
  const add = (event: SyntheticEvent) => {
    event.preventDefault();
    if (isNew) {
      lead.mutate(
        { ...place, port, address: text.trim().toLowerCase() },
        {
          failed: SHOWN_HERE,
          onSuccess: () => {
            setText("");
          },
        },
      );
    }
  };
  return (
    <section aria-label={`Port ${port}`} className="grid gap-1">
      <div className="flex min-h-7 items-center gap-2">
        <span className="font-mono text-xs">{port}</span>
        <span className="min-w-0 flex-1 truncate">{program}</span>
        {isOpen && (
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={`Close ${port} to browsers`}
            disabled={close.isPending}
            onClick={() => {
              close.mutate({ ...place, port }, { failed: `Couldn't close port ${port}` });
            }}
          >
            Close
          </Button>
        )}
      </div>
      <ul className="grid gap-1 ps-4 text-xs text-muted-foreground">
        <li className="truncate">{addressOf(at, port)}</li>
        {addresses.map((address) => (
          <li key={address} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{address}</span>
            <Button
              size="xs"
              variant="ghost-muted"
              aria-label={`Remove ${address}`}
              disabled={unlead.isPending}
              onClick={() => {
                unlead.mutate({ projectId: place.projectId, address }, { failed: `Couldn't remove ${address}` });
              }}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <form className="flex gap-2 ps-4" onSubmit={add}>
        <Input
          size="sm"
          aria-label={`Another address for ${port}`}
          placeholder="https://app.example.com"
          value={text}
          onChange={({ currentTarget }) => {
            setText(currentTarget.value);
          }}
        />
        <Button type="submit" size="sm" variant="outline" disabled={!isNew || lead.isPending}>
          Add
        </Button>
      </form>
      {isNew && !isHarmless && (
        <p className="ps-4 text-xs text-warning-foreground">{`Cookies of ${parts.name} go there.`}</p>
      )}
      {lead.error !== null && <Note tone="bad">{lead.error.message}</Note>}
    </section>
  );
}

/** Whoever sees the browser at Aperture sees what it shows of an environment too. */
function SeenBy({ id }: { readonly id: BrowserId }) {
  const who = whoSees(useSeenBy(id) ?? { place: null, links: 0 });
  return who === undefined ? null : (
    <p className="border-t pt-2 text-xs text-muted-foreground">{`${who.charAt(0).toUpperCase()}${who.slice(1)} see this browser too.`}</p>
  );
}
