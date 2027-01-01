import { useAllowComputer, useDenyComputer, useWaitingComputers } from "@loft/client/queries/computers";
import type { WaitingComputer } from "@loft/domain/Computer";
import { ENVIRONMENT_NAME, environmentNameFrom } from "@loft/domain/Environment";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { Field } from "@loft/ui/fields";

import { called } from "#/components/programs/called.ts";
import { ReviewDialog, WaitingReview } from "#/components/programs/WaitingReview.tsx";
import type { ReviewProps } from "#/components/programs/WaitingReview.tsx";

export function WaitingComputers() {
  return (
    <WaitingReview
      waiting={useWaitingComputers().data ?? []}
      idOf={(computer) => computer.key}
      title="Waiting for your approval"
      description="Someone is connecting these computers with Loft Link."
      rowTitle="A computer wants to connect"
      dialog={AllowDialog}
    />
  );
}

function AllowDialog({ request: { key, name, code }, onClose }: ReviewProps<WaitingComputer>) {
  const allow = useAllowComputer();
  const deny = useDenyComputer();
  const zones = useZonesField({ of: "use", first: undefined });

  return (
    <ReviewDialog
      title="Connect this computer to Loft?"
      code={code}
      isDeclining={deny.isPending}
      onDecline={(options) => deny.mutate(key, options)}
      onAllow={(chosen) => allow.mutateAsync({ key, name: chosen, zones: zones.zones })}
      onClose={onClose}
    >
      <Field
        label="Name"
        hint="Agents use this name."
        name="name"
        required
        {...ENVIRONMENT_NAME}
        defaultValue={environmentNameFrom(name)}
      />
      {zones.field}
      <p className="text-xs text-muted-foreground">
        It calls itself {called(name)}. Agents only see folders allowed on the computer itself.
      </p>
    </ReviewDialog>
  );
}
