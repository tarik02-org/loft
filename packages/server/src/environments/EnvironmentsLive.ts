import * as Layer from "effect/Layer";

import { BroughtProgramLive } from "./BroughtProgramLive.ts";
import { ComputerLinksLive } from "./ComputerLinksLive.ts";
import { ComputerStoreLive } from "./ComputerStoreLive.ts";
import { EnvironmentConnectionsLive } from "./EnvironmentConnectionsLive.ts";
import { EnvironmentFilesLive } from "./EnvironmentFilesLive.ts";
import { EnvironmentPortsLive } from "./EnvironmentPortsLive.ts";
import { EnvironmentProgramsLive } from "./EnvironmentProgramsLive.ts";
import { EnvironmentShellsLive } from "./EnvironmentShellsLive.ts";
import { EnvironmentTerminalsLive } from "./EnvironmentTerminalsLive.ts";
import { KeyForwardingLive } from "./KeyForwardingLive.ts";
import { LocalSandboxLive } from "./LocalSandboxLive.ts";
import { ProgramFilesLive } from "./ProgramFiles.ts";
import { ReleaseAddressLive } from "../updates/ReleaseAddressLive.ts";
import { SshIdentitiesLive } from "./SshIdentitiesLive.ts";
import { SupportProgramsLive } from "./SupportProgramsLive.ts";
import { TicketStoreLive } from "./TicketStoreLive.ts";

/** All that is done in environments, each on what comes after it. */
export const EnvironmentsLive = Layer.mergeAll(
  EnvironmentPortsLive,
  EnvironmentTerminalsLive,
  KeyForwardingLive,
  LocalSandboxLive,
).pipe(
  Layer.provideMerge(BroughtProgramLive),
  Layer.provideMerge(EnvironmentFilesLive),
  Layer.provideMerge(EnvironmentProgramsLive),
  Layer.provideMerge(EnvironmentShellsLive),
  Layer.provideMerge(EnvironmentConnectionsLive),
  // Plugins sign in with keys too.
  Layer.provideMerge(SshIdentitiesLive),
  Layer.provideMerge(
    Layer.provideMerge(ComputerLinksLive, Layer.mergeAll(ComputerStoreLive, TicketStoreLive, ProgramFilesLive)),
  ),
  Layer.provideMerge(Layer.provide(SupportProgramsLive, ReleaseAddressLive)),
);
