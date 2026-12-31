import type { CredentialRef } from "@loft/domain/Credential";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { TrustView } from "@loft/plugin/kit/TrustView";
import { FORM_WIDTH, Modal } from "@loft/ui/dialogs";
import { useEffect, useEffectEvent } from "react";

import type { HostId } from "../Host.ts";
import { useHosts, useTrust, useUntrusted } from "../client/hosts.ts";

interface TrustHostProps {
  readonly hostId: HostId;
  /** Whether those that are trusted are asked for their keys too. */
  readonly isAnew?: boolean;
  /** Whether it was added just now. */
  readonly isNew?: boolean;
  /** The pair of keys that was made for it just now. */
  readonly pair?: CredentialRef | undefined;
  /** All on the way to it are trusted, and it too. */
  readonly onTrusted?: () => void;
  readonly onClose: () => void;
}

/** Goes from one to the next on the way to a host. In a `Modal`. */
export function TrustHost({ hostId, isAnew = false, isNew = false, pair, onTrusted, onClose }: TrustHostProps) {
  const hosts = useHosts();
  const { data: found, error, isFetching, refetch } = useUntrusted(hostId, isAnew);
  const trust = useTrust();
  const isOver = found === null && !isFetching;
  const end = useEffectEvent(() => {
    onTrusted?.();
    onClose();
  });
  useEffect(() => {
    if (isOver) {
      end();
    }
  }, [isOver]);
  const nameOf = (id: HostId) => hosts.find((host) => host.id === id)?.name ?? "the host";
  return (
    <TrustView
      name={nameOf(found?.hostId ?? hostId)}
      isNew={isNew && (found?.hostId ?? hostId) === hostId}
      // The one from before is not to be taken for that of the next.
      fingerprints={isFetching || found === null || found === undefined ? undefined : [found.fingerprint]}
      isChanged={found?.isChanged === true}
      unseen={{ error, isAsking: isFetching, askAgain: () => void refetch() }}
      trusting={{
        error: trust.error,
        isPending: trust.isPending,
        trust: () => {
          if (found !== null && found !== undefined) {
            trust.mutate(found, { failed: SHOWN_HERE });
          }
        },
      }}
      pair={found?.hostId === hostId ? pair : undefined}
      onClose={onClose}
    />
  );
}

export const TrustHostDialog = (props: TrustHostProps) => (
  <Modal className={FORM_WIDTH} onClose={props.onClose}>
    <TrustHost {...props} />
  </Modal>
);
