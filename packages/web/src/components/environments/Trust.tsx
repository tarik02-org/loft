import type { CredentialRef } from "@loft/domain/Credential";
import type * as Environment from "@loft/domain/Environment";
import { useQuery } from "@tanstack/react-query";

import { scanHostKey, useTrustHostKey } from "@loft/client/queries/environments";
import { KEYS } from "@loft/client/connection/keys";
import { TrustView } from "@loft/plugin/kit/TrustView";
import { FORM_WIDTH, Modal } from "@loft/ui/dialogs";

export interface TrustProps {
  readonly environment: Environment.Environment;
  /** Whether it was added just now. */
  readonly isNew?: boolean;
  /** The pair of keys that was made for it, whose public one it does not have yet. */
  readonly pair?: CredentialRef | undefined;
  readonly onClose: () => void;
}

export const TrustDialog = (props: TrustProps) => (
  <Modal className={FORM_WIDTH} onClose={props.onClose}>
    <Trust {...props} />
  </Modal>
);

/** Checks an SSH host's key and the connection to it. */
export function Trust({ environment, isNew = false, pair, onClose }: TrustProps) {
  const scan = useQuery({
    queryKey: [...KEYS.hostKey, environment.id],
    queryFn: () => scanHostKey(environment.id),
    // Asked anew each time, but not while somebody compares it.
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const trust = useTrustHostKey(environment);
  return (
    <TrustView
      name={environment.name}
      isNew={isNew}
      fingerprints={scan.data?.fingerprints}
      unseen={{ error: scan.error, isAsking: scan.isFetching, askAgain: () => void scan.refetch() }}
      trusting={{
        error: trust.error,
        isPending: trust.isPending,
        trust: () => {
          if (scan.data !== undefined) {
            trust.mutate(scan.data);
          }
        },
      }}
      isDone={trust.data !== undefined}
      pair={pair}
      onClose={onClose}
    >
      {trust.data !== undefined && (
        <p>
          Connected: {trust.data.os} {trust.data.arch}, home {trust.data.home}
        </p>
      )}
    </TrustView>
  );
}
