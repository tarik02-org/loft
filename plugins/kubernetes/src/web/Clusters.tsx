import { refOf } from "@loft/domain/Equipment";
import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { Level } from "@loft/plugin/kit/Level";
import { PermissionsOf } from "@loft/plugin/kit/PermissionsOf";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { Button } from "@loft/ui/button";
import { ConnectionDialog, ConnectionMark } from "@loft/ui/ConnectionStatus";
import { DialogPresence } from "@loft/ui/dialogs";
import { PencilIcon, RefreshCwIcon, ShipWheelIcon, StampIcon } from "lucide-react";
import { useState } from "react";

import type { Cluster } from "../Cluster.ts";
import { useClusterList, useLookAgain, useLookAt, useRemoveCluster } from "../client/clusters.ts";
import { permissionsOf } from "../client/permissions.ts";
import { PLUGIN } from "../topics.ts";
import { ClusterDialog, KubeconfigDialog } from "./ClusterDialog.tsx";
import { KUBECONFIG, useDescribing, useStatusOf } from "./ClustersKnown.tsx";

/** The clusters that agents work on. */
export function Clusters() {
  const { data: clusters, error } = useClusterList();
  const describe = useDescribing();
  const statusOf = useStatusOf();
  const remove = useRemoveCluster();
  const again = useLookAgain();
  const { isOff, entry } = useTurnedOff(PLUGIN);
  const [asked, setAsked] = useState<{ readonly _tag: "Change" | "Permissions"; readonly cluster: Cluster }>();
  const close = () => {
    setAsked(undefined);
  };
  return (
    <>
      <ConnectedThings
        title="Clusters"
        one="cluster"
        things={clusters}
        error={error}
        keyOf={({ id }) => id}
        nameOf={({ name }) => name}
        iconOf={() => ShipWheelIcon}
        detail={describe}
        wordsOf={({ name }) => refOf(PLUGIN, name)}
        state={(cluster) => (
          <>
            <ConnectionMark state={statusOf(cluster).state} />
            {!isOff(cluster.id) && <Level page={PLUGIN} row={cluster.id} />}
          </>
        )}
        opens={() => "look"}
        dialog={(cluster, onClose) =>
          cluster === undefined ? (
            <ClusterDialog onClose={onClose} />
          ) : (
            <OpenCluster
              cluster={cluster}
              onChange={() => {
                onClose();
                setAsked({ _tag: "Change", cluster });
              }}
              onClose={onClose}
            />
          )
        }
        entries={(cluster) => [
          {
            label: "Change…",
            icon: PencilIcon,
            onSelect: () => {
              setAsked({ _tag: "Change", cluster });
            },
          },
          {
            label: "Permissions…",
            icon: StampIcon,
            onSelect: () => {
              setAsked({ _tag: "Permissions", cluster });
            },
          },
          !isOff(cluster.id) && {
            label: "Check again",
            icon: RefreshCwIcon,
            onSelect: () => {
              again.mutate(cluster.id, { failed: `Couldn't check ${cluster.name}` });
            },
          },
          entry(cluster.id),
        ]}
        onRemove={({ id }) => remove.run(id)}
        warning={() => "Agents can no longer use it, and nothing there wakes them. Nothing changes in the cluster."}
      />
      <DialogPresence>
        {asked === undefined ? undefined : asked._tag === "Change" ? (
          <ClusterDialog cluster={asked.cluster} onClose={close} />
        ) : (
          <PermissionsOf
            title={`Agents on ${asked.cluster.name}`}
            policy="Kubernetes clusters"
            things={permissionsOf(asked.cluster.name)}
            onClose={close}
          />
        )}
      </DialogPresence>
    </>
  );
}

interface OpenClusterProps {
  readonly cluster: Cluster;
  readonly onChange: () => void;
  readonly onClose: () => void;
}

function OpenCluster({ cluster, onChange, onClose }: OpenClusterProps) {
  useLookAt(cluster.id);
  const describe = useDescribing();
  const status = useStatusOf()(cluster);
  return (
    <ConnectionDialog
      title={cluster.name}
      detail={describe(cluster)}
      status={status}
      actions={status.state._tag === "Broken" && <Button onClick={onChange}>Change…</Button>}
      onClose={onClose}
    />
  );
}

export const AddCluster = ({ which, onClose }: { readonly which: string; readonly onClose: () => void }) =>
  which === KUBECONFIG ? <KubeconfigDialog onClose={onClose} /> : <ClusterDialog onClose={onClose} />;
