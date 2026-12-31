import { groupNamed, refOf } from "@loft/domain/Equipment";
import { usePreferenceSet } from "@loft/plugin/client/view";
import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { Level } from "@loft/plugin/kit/Level";
import { NewEnvironmentOf } from "@loft/plugin/kit/NewEnvironmentOf";
import { PermissionsOf } from "@loft/plugin/kit/PermissionsOf";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { State } from "@loft/ui/notes";
import * as Listed from "@loft/utils/Listed";
import * as Effect from "effect/Effect";
import { FingerprintIcon, FolderIcon, ServerIcon, SquareTerminalIcon, StampIcon } from "lucide-react";
import { useState } from "react";

import { behind } from "../Host.ts";
import type { Host, HostId } from "../Host.ts";
import { hostRows } from "../client/hostRows.ts";
import type { HostRow } from "../client/hostRows.ts";
import { useHostList, useRemoveHost } from "../client/hosts.ts";
import { FILES_TAB, TERMINAL_TAB } from "../client/tabs.ts";
import { PLUGIN } from "../topics.ts";
import { permissionsOf } from "../client/permissions.ts";
import { ConfigDialog } from "./ConfigDialog.tsx";
import { HostDialog } from "./HostDialog.tsx";
import { TrustHostDialog } from "./TrustHost.tsx";
import { useDescribing, CONFIG } from "./HostsKnown.tsx";

const keyOf = (row: HostRow) => (row._tag === "Group" ? `group ${row.name}` : row.host.id);

/** The inventory: hosts under their groups. */
export function Hosts() {
  const { data: hosts, error } = useHostList();
  const remove = useRemoveHost();
  const isUsableHere = useIsUsableHere();
  const folded = usePreferenceSet("ssh/folded");
  const describe = useDescribing(hosts ?? []);
  const [trusting, setTrusting] = useState<HostId>();
  /** The host that an environment is to be made of. */
  const [making, setMaking] = useState<Host>();
  /** The group whose permissions are open. */
  const [deciding, setDeciding] = useState<string>();
  return (
    <>
      <ConnectedThings<HostRow>
        title="Hosts"
        one="host"
        things={hosts && hostRows(hosts.filter((one) => isUsableHere(one.zones)))}
        error={error}
        keyOf={keyOf}
        keysOf={(row) => (row._tag === "Group" ? row.hosts.map(({ id }) => id) : [row.host.id])}
        nameOf={(row) => (row._tag === "Group" ? row.name : row.host.name)}
        iconOf={(row) => (row._tag === "Group" ? undefined : ServerIcon)}
        detail={describe}
        wordsOf={(row) => (row._tag === "Group" ? row.name : refOf(PLUGIN, row.host.name))}
        isWithin={(row) => row._tag === "Host" && row.host.group !== null}
        foldOf={(row) =>
          row._tag === "Host"
            ? undefined
            : {
                isOpen: !folded.has(row.name),
                onToggle: () => {
                  folded.toggle(row.name);
                },
              }
        }
        state={(row) =>
          row._tag === "Group" ? (
            <Level group={groupNamed(PLUGIN, row.name)} />
          ) : (
            <>
              {!row.host.isTrusted && <State tone="warning">Not trusted</State>}
              <Level page={PLUGIN} row={row.host.id} />
            </>
          )
        }
        control={(row) => row._tag === "Host" && <OpenHost host={row.host} />}
        entries={(row) => [
          row._tag === "Host" &&
            !row.host.isTrusted && {
              label: "Trust…",
              icon: FingerprintIcon,
              onSelect: () => {
                setTrusting(row.host.id);
              },
            },
          row._tag === "Host" && {
            label: "Use as an environment…",
            icon: ServerIcon,
            onSelect: () => {
              setMaking(row.host);
            },
          },
          row._tag === "Group" && {
            label: "Permissions…",
            icon: StampIcon,
            onSelect: () => {
              setDeciding(row.name);
            },
          },
        ]}
        dialog={(row, onClose) => <HostDialog host={row?._tag === "Host" ? row.host : undefined} onClose={onClose} />}
        opens={(row) => (row._tag === "Host" ? "change" : "nothing")}
        onRemove={(row) => (row._tag === "Host" ? remove.run(row.host.id) : Effect.void)}
        isLasting={(row) => row._tag === "Group"}
        warning={(row) => {
          const others = row._tag === "Host" ? behind(hosts ?? [], row.host.id).map(({ name }) => name) : [];
          return [
            "Its terminals close. Nothing changes on the host itself.",
            ...(others.length === 0 ? [] : [`It is taken from the jump hosts of ${Listed.and(others)}.`]),
          ].join(" ");
        }}
      />
      <DialogPresence>
        {trusting === undefined ? undefined : (
          <TrustHostDialog
            hostId={trusting}
            onClose={() => {
              setTrusting(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {making === undefined ? undefined : (
          <NewEnvironmentOf
            page={PLUGIN}
            row={making.id}
            name={making.name}
            host={making.address}
            zones={making.zones}
            onClose={() => {
              setMaking(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {deciding === undefined ? undefined : (
          <PermissionsOf
            title={`Agents on ${deciding}`}
            policy="SSH hosts"
            things={permissionsOf(deciding)}
            onClose={() => {
              setDeciding(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

function OpenHost({ host: { id, name } }: { readonly host: Host }) {
  const goTo = useGoTo();
  const start = useStart();
  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        title="Terminal"
        aria-label={`Terminal of ${name}`}
        onClick={() => {
          start(goTo.page(TERMINAL_TAB.at({ hostId: id })));
        }}
      >
        <SquareTerminalIcon />
      </Button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        title="Files"
        aria-label={`Files of ${name}`}
        onClick={() => {
          start(goTo.page(FILES_TAB.at({ hostId: id })));
        }}
      >
        <FolderIcon />
      </Button>
    </>
  );
}

export const AddHost = ({ which, onClose }: { readonly which: string; readonly onClose: () => void }) =>
  which === CONFIG ? <ConfigDialog onClose={onClose} /> : <HostDialog onClose={onClose} />;
