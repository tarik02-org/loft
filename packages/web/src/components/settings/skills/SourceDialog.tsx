import { useSkillsThere } from "@loft/client/queries/skills";
import { folderOf, placeOf } from "@loft/domain/Skill";
import type { Skill, SkillPlace } from "@loft/domain/Skill";
import { Modal, ModalView } from "@loft/ui/dialogs";
import { Spinner } from "@loft/ui/spinner";

import {
  CHOICE_BOX,
  CHOICE_DESCRIPTION,
  CHOICE_DIALOG,
  SkillChoice,
} from "#/components/settings/skills/SkillChoice.tsx";
import { folderAround } from "#/components/settings/skills/choosables.ts";
import { useSkillChoice } from "#/components/settings/skills/useSkillChoice.ts";

interface SourceDialogProps {
  readonly name: string;
  /** All that was taken from there as somebody came. */
  readonly skills: ReadonlyArray<Skill>;
  readonly onClose: () => void;
}

/** What is taken from a source, beside all that it has now. */
export function SourceDialog({ name, skills, onClose }: SourceDialogProps) {
  const [first] = skills;
  const place = first && placeOf(first.source);
  return (
    <Modal className={CHOICE_DIALOG} onClose={onClose}>
      {place !== undefined && (
        <There
          name={name}
          source={place}
          within={folderAround(skills.flatMap(({ source }) => folderOf(source) ?? []))}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

interface ThereProps {
  readonly name: string;
  readonly source: SkillPlace;
  readonly within: string;
  readonly onClose: () => void;
}

function There({ name, source, within, onClose }: ThereProps) {
  const { data, error } = useSkillsThere(source, within);
  const { state, choose, close } = useSkillChoice(onClose);
  return data === undefined ? (
    <ModalView
      title={name}
      description={CHOICE_DESCRIPTION}
      className={CHOICE_BOX}
      error={error}
      closing="Cancel"
      onClose={close}
    >
      {error === null && <Spinner size="lg" tone="muted" className="col-span-full m-auto max-sm:my-40" />}
    </ModalView>
  ) : (
    <SkillChoice
      title={name}
      offer={data.found}
      place={data.place}
      isBusy={state._tag === "Choosing"}
      error={state._tag === "Reviewing" ? state.error : null}
      closing="Cancel"
      onChoose={(wanted) => {
        choose(data, wanted);
      }}
      onClose={close}
    />
  );
}
