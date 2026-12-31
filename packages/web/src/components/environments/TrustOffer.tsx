import { untrustedIn } from "@loft/domain/Environment";
import { showHidden } from "@loft/domain/hiddenText";
import type { EnvironmentNoticeProps } from "@loft/plugin/kit/EnvironmentNotice";
import { Button } from "@loft/ui/button";

import { AsleepNotice } from "#/components/environments/EnvironmentState.tsx";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";

/** Beside what could not be done: asks about the key of a host that nobody has trusted. Nothing for any other reason. */
export function TrustOffer({ error }: { readonly error: unknown }) {
  const name = untrustedIn(error);
  return name === undefined ? null : <TrustButton name={name} />;
}

/** The same for an environment by its name. */
export function TrustButton({ name }: { readonly name: string }) {
  const ask = useAsk();
  return (
    <Button
      size="xs"
      variant="outline"
      className="shrink-0"
      onClick={() => {
        ask({ kind: "trust", name });
      }}
    >
      Trust…
    </Button>
  );
}

/** Why an environment did not answer. One that sleeps is no error, and is left asleep by a look at what is in it. */
export const EnvironmentNotice = ({ environmentId, error }: EnvironmentNoticeProps) => (
  <AsleepNotice environmentId={environmentId}>
    <span className="inline-flex flex-wrap items-center justify-center gap-2">
      {showHidden(error.message)}
      <TrustOffer error={error} />
    </span>
  </AsleepNotice>
);
