import { useLetProgramIn, useRefuseProgram, useWaitingPrograms } from "@loft/client/auth/auth";
import type { WaitingProgram } from "@loft/domain/Auth";
import { Field } from "@loft/ui/fields";

import { ReviewDialog, WaitingReview } from "#/components/programs/WaitingReview.tsx";
import type { ReviewProps } from "#/components/programs/WaitingReview.tsx";

export function WaitingPrograms() {
  return (
    <WaitingReview
      waiting={useWaitingPrograms().data ?? []}
      idOf={(program) => program.code}
      title="Waiting to sign in"
      description="Someone ran “loft login” on these computers."
      rowTitle="A computer wants to sign in"
      dialog={LetInDialog}
    />
  );
}

function LetInDialog({ request: { code, name }, onClose }: ReviewProps<WaitingProgram>) {
  const letIn = useLetProgramIn();
  const refuse = useRefuseProgram();

  return (
    <ReviewDialog
      title="Let this computer act for you in Loft?"
      code={code}
      isDeclining={refuse.isPending}
      onDecline={(options) => refuse.mutate(code, options)}
      onAllow={(chosen) => letIn.mutateAsync({ code, name: chosen })}
      onClose={onClose}
    >
      <Field label="Name" name="name" required maxLength={100} defaultValue={name} />
    </ReviewDialog>
  );
}
