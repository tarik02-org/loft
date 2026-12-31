import { groupNamed, refOf } from "@loft/domain/Equipment";
import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { Level } from "@loft/plugin/kit/Level";
import { PermissionsOf } from "@loft/plugin/kit/PermissionsOf";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { DialogPresence } from "@loft/ui/dialogs";
import { DatabaseIcon, ListChecksIcon, StampIcon } from "lucide-react";
import { useState } from "react";

import type { ConnectionId } from "../Connection.ts";
import { useConnectionList, useRemoveBucket, useRemoveConnection } from "../client/connections.ts";
import { permissionsOf } from "../client/permissions.ts";
import { s3Rows } from "../client/rows.ts";
import type { S3Row } from "../client/rows.ts";
import { PLUGIN } from "../topics.ts";
import { ChooseBucketsDialog } from "./ChooseBuckets.tsx";
import { ConnectionDialog } from "./ConnectionDialog.tsx";
import { useDescribing } from "./ConnectionsKnown.tsx";
import { OpenBucketDialog } from "./OpenBucketDialog.tsx";

const keyOf = (row: S3Row) => (row._tag === "Connection" ? row.connection.id : row.bucket.id);
const nameOf = (row: S3Row) => (row._tag === "Connection" ? row.connection.name : row.bucket.name);

const warningOf = (row: S3Row): string =>
  row._tag === "Connection"
    ? "Agents no longer reach its buckets. Nothing changes in them."
    : row.connection.hasAll
      ? `Agents still reach all of it, as ${row.connection.name} is set to all buckets. To close it, add an exception there.`
      : "Agents no longer reach it. Nothing changes in it.";

/** The services with buckets, and below each those that agents reach one by one. */
export function Connections() {
  const { data, error } = useConnectionList();
  const removeConnection = useRemoveConnection();
  const removeBucket = useRemoveBucket();
  const isUsableHere = useIsUsableHere();
  const describe = useDescribing();
  /** The connection whose buckets are being chosen. */
  const [choosing, setChoosing] = useState<ConnectionId>();
  /** The row whose permissions are open. */
  const [deciding, setDeciding] = useState<S3Row>();
  return (
    <>
      <ConnectedThings<S3Row>
        title="S3"
        one="connection"
        things={data && s3Rows(data.filter(({ zones }) => isUsableHere(zones)))}
        error={error}
        keyOf={keyOf}
        keysOf={(row) => [row.connection.id]}
        nameOf={nameOf}
        iconOf={(row) => (row._tag === "Connection" ? DatabaseIcon : undefined)}
        detail={describe}
        wordsOf={(row) => refOf(PLUGIN, nameOf(row))}
        isWithin={(row) => row._tag === "Bucket"}
        state={(row) =>
          row._tag === "Bucket" ? (
            <Level page={PLUGIN} row={row.bucket.id} />
          ) : row.connection.hasAll ? (
            <Level page={PLUGIN} row={row.connection.id} />
          ) : (
            row.connection.buckets.length > 0 && <Level group={groupNamed(PLUGIN, row.connection.name)} />
          )
        }
        entries={(row) => [
          row._tag === "Connection" && {
            label: "Buckets…",
            icon: ListChecksIcon,
            onSelect: () => {
              setChoosing(row.connection.id);
            },
          },
          {
            label: "Permissions…",
            icon: StampIcon,
            onSelect: () => {
              setDeciding(row);
            },
          },
        ]}
        dialog={(row, onClose) =>
          row?._tag === "Bucket" ? (
            <OpenBucketDialog bucket={row.bucket} connection={row.connection} onClose={onClose} />
          ) : (
            <ConnectionDialog connection={row?.connection} onClose={onClose} />
          )
        }
        onRemove={(row) =>
          row._tag === "Connection" ? removeConnection.run(row.connection.id) : removeBucket.run(row.bucket.id)
        }
        warning={warningOf}
      />
      <DialogPresence>
        {choosing === undefined ? undefined : (
          <ChooseBucketsDialog
            id={choosing}
            onClose={() => {
              setChoosing(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {deciding === undefined ? undefined : (
          <PermissionsOf
            title={`Agents in ${nameOf(deciding)}`}
            policy="S3 buckets"
            things={permissionsOf(
              deciding._tag === "Connection" ? { group: deciding.connection.name } : { target: deciding.bucket.name },
            )}
            onClose={() => {
              setDeciding(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

export const AddConnection = ({ onClose }: { readonly onClose: () => void }) => <ConnectionDialog onClose={onClose} />;
