import { useSetSkillScope } from "@loft/client/queries/skills";
import type { EntityScope } from "@loft/domain/EntityScope";
import type { Skill } from "@loft/domain/Skill";
import { ALL_ZONES } from "@loft/domain/Zones";
import { Modal, ModalForm } from "@loft/ui/dialogs";
import { useState } from "react";

import { EntityScopeField } from "#/components/settings/EntityScopeField.tsx";

/** Asks where agents can use a skill. */
export function Availability({ skill, onClose }: { readonly skill: Skill; readonly onClose: () => void }) {
  const [scope, setScope] = useState<EntityScope>(() =>
    skill.projectId === undefined ? { zones: skill.zones ?? ALL_ZONES } : { projectId: skill.projectId },
  );
  const change = useSetSkillScope(skill.name);
  return (
    <Modal onClose={onClose}>
      <ModalForm
        title={`Change availability of ${skill.name}`}
        action="Save"
        onSubmit={() => change.run(scope)}
        onSaved={onClose}
        onCancel={onClose}
      >
        <EntityScopeField value={scope} onChange={setScope} />
      </ModalForm>
    </Modal>
  );
}
