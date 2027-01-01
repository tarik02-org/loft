import type { CredentialRef } from "@loft/domain/Credential";
import type { InstanceRef } from "@loft/domain/Equipment";
import { visibleLevels } from "@loft/domain/LevelList";
import type { Project, ProjectId } from "@loft/domain/Project";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import type { TurnedOff } from "@loft/domain/TurnedOff";
import type { Zones } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";

import { useIsAway } from "#/connection/connection.ts";
import { onSignInBack } from "#/connection/signingIn.ts";
import { uploadInPieces } from "#/connection/uploading.ts";
import { equipmentAt, levelsOf, onPage } from "#/equipment/equipment.ts";
import {
  finishSignIn,
  NO_CONNECTIONS,
  startSignIn,
  useConnect,
  useConnections,
  useCreateApp,
  useSaveService,
} from "#/queries/connections.ts";
import { bringOf, bringThreads } from "#/queries/broughtThreads.ts";
import { useCreateCredential, useRemoveCredential, useUpdateCredential } from "#/queries/credentials.ts";
import { useBringInAnywhere } from "#/queries/equipment.ts";
import {
  useCredentials,
  useLevels,
  useModels,
  useOlder,
  useProjects,
  useThreads,
  useTurnedOffList,
} from "#/queries/lists.ts";
import { useEquipmentLists } from "#/queries/together.ts";
import { useSetTurnedOff } from "#/queries/turnedOff.ts";
import { settingsFor } from "#/settings/settingsFor.ts";

/** What plugins get from whoever draws Loft and is no drawing itself. Whoever does so adds the parts that are. */
export function useGivenToPlugins() {
  const isAway = useIsAway();
  const lists = useEquipmentLists();
  const { zones, environments } = lists;
  const levels = useLevels();
  const models = useModels();
  const threads = useThreads();
  const older = useOlder();
  const projects = useProjects();
  const credentials = useCredentials();
  const { run: createCredential } = useCreateCredential();
  const { run: removeCredential } = useRemoveCredential();
  const { run: updateCredential } = useUpdateCredential();
  const { run: connect } = useConnect();
  const { run: createApp } = useCreateApp();
  const { run: saveService } = useSaveService();
  const { run: bringIn } = useBringInAnywhere();
  const connections = useConnections().data ?? NO_CONNECTIONS;
  const turnedOffList = useTurnedOffList();
  const { mutate: turnOff } = useSetTurnedOff();
  return {
    kit: {
      zones,
      credentials,
      createCredential,
      removeCredential,
      moveCredential: (ref: CredentialRef, own: Zones) =>
        updateCredential({
          ref,
          zones: own,
          description: credentials.find((one) => one.ref === ref)?.description ?? "",
        }),
      connect,
      createApp,
      saveService,
      startSignIn,
      finishSignIn,
      onSignInBack,
    },
    known: {
      upload: uploadInPieces,
      threads,
      older: { inProjects: older, bring: bringThreads, bringOf },
      projects,
      zones,
      levels: { made: levels, visible: visibleLevels(levels, lists.settings) },
      models,
      environments,
      connections,
      isAway,
      equipment: {
        equipmentIn: (project: Project, page: SettingsPageId) =>
          onPage(lists, project, settingsFor(lists, project), page),
        whereElse: (page: SettingsPageId, row: string) => {
          const instance = equipmentAt(lists.equipment, page, row);
          const elsewhere = instance === undefined ? [] : levelsOf(lists, instance).elsewhere;
          return elsewhere.length === 0 ? undefined : elsewhere.join(" · ");
        },
        bringIn: (projectId: ProjectId, ref: InstanceRef) => Effect.asVoid(bringIn({ projectId, ref })),
      },
      turnedOff: {
        list: turnedOffList,
        set: (row: TurnedOff, isOff: boolean) => {
          turnOff({ ...row, isOff }, { failed: `Couldn't turn it ${isOff ? "off" : "on"}` });
        },
      },
    },
  };
}
