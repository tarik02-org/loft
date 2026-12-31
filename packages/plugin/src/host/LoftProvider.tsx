import type { Connections } from "@loft/domain/Connection";
import type { Environment } from "@loft/domain/Environment";
import type { Level } from "@loft/domain/Level";
import type { Model } from "@loft/domain/Model";
import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import type { Zone, ZoneId } from "@loft/domain/Zone";
import type { ReactNode } from "react";

import type { KnownEquipment, PageProperties, SignInOutcome } from "../client/known.ts";
import type { PlaceEntries } from "../web/Entries.ts";
import type { Upload } from "../web/upload.ts";
import { AppPartsContext } from "./appParts.ts";
import type { DrawnByApp } from "./appParts.ts";
import {
  AwayContext,
  PagePropertiesContext,
  ConnectionsContext,
  EnvironmentsContext,
  EquipmentContext,
  LevelsContext,
  ModelsContext,
  OlderThreadsContext,
  ProjectsContext,
  SignedInContext,
  ThreadsContext,
  TurnedOffContext,
  ZoneForNewContext,
  ZonesContext,
} from "./clientContexts.ts";
import type { OlderThreads, TurningOff } from "./clientContexts.ts";
import { PlaceEntriesContext, UploadContext } from "./contexts.ts";
import { CredentialsContext } from "./credentialsKit.ts";
import type { CredentialsKit } from "./credentialsKit.ts";

export interface LoftProviderProps {
  readonly parts: Partial<DrawnByApp>;
  readonly placeEntries: PlaceEntries;
  readonly upload: Upload;
  readonly zoneForNew: () => ZoneId;
  readonly credentials: CredentialsKit;
  readonly threads: ReadonlyArray<Thread>;
  readonly older: OlderThreads;
  readonly projects: ReadonlyArray<Project>;
  readonly zones: ReadonlyArray<Zone>;
  readonly levels: ReadonlyArray<Level>;
  readonly models: ReadonlyArray<Model>;
  readonly environments: ReadonlyArray<Environment>;
  readonly equipment: KnownEquipment;
  readonly connections: Connections;
  readonly turnedOff: TurningOff;
  readonly signedIn: SignInOutcome | null;
  readonly isAway: boolean;
  readonly properties: PageProperties;
  readonly children?: ReactNode;
}

/** Gives components of plugins all that they may ask the app for. */
export const LoftProvider = ({
  parts,
  placeEntries,
  upload,
  zoneForNew,
  credentials,
  threads,
  older,
  projects,
  zones,
  levels,
  models,
  environments,
  equipment,
  connections,
  turnedOff,
  signedIn,
  isAway,
  properties,
  children,
}: LoftProviderProps) => (
  <AppPartsContext value={parts}>
    <PlaceEntriesContext value={placeEntries}>
      <UploadContext value={upload}>
        <ZoneForNewContext value={zoneForNew}>
          <CredentialsContext value={credentials}>
            <ThreadsContext value={threads}>
              <ProjectsContext value={projects}>
                <ZonesContext value={zones}>
                  <EnvironmentsContext value={environments}>
                    <EquipmentContext value={equipment}>
                      <ConnectionsContext value={connections}>
                        <SignedInContext value={signedIn}>
                          <LevelsContext value={levels}>
                            <ModelsContext value={models}>
                              <TurnedOffContext value={turnedOff}>
                                <PagePropertiesContext value={properties}>
                                  <AwayContext value={isAway}>
                                    <OlderThreadsContext value={older}>{children}</OlderThreadsContext>
                                  </AwayContext>
                                </PagePropertiesContext>
                              </TurnedOffContext>
                            </ModelsContext>
                          </LevelsContext>
                        </SignedInContext>
                      </ConnectionsContext>
                    </EquipmentContext>
                  </EnvironmentsContext>
                </ZonesContext>
              </ProjectsContext>
            </ThreadsContext>
          </CredentialsContext>
        </ZoneForNewContext>
      </UploadContext>
    </PlaceEntriesContext>
  </AppPartsContext>
);
