import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AttachmentId } from "@loft/domain/Attachment";
import type { ProjectId } from "@loft/domain/Project";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { Attachments } from "../../../src/files/Attachments.ts";
import type { KeptAttachment } from "../../../src/files/Attachments.ts";
import { SkillFiles } from "../../../src/files/SkillFiles.ts";
import { WorkspaceFiles } from "../../../src/files/WorkspaceFiles.ts";
import { makeWorkspaceFiles } from "../../../src/files/WorkspaceFilesLive.ts";
import { SecretsLive } from "../../../src/secrets/SecretsLive.ts";
import { ShellLive } from "../../../src/shell/ShellLive.ts";
import { DataDirectory } from "../../../src/site/DataDirectory.ts";
import type { OfferedFile } from "../../../src/skills/Skills.ts";
import { utf8 } from "../plain.ts";

/** What a project has beside the files that somebody wrote. */
export interface Beside {
  /** Those that came last come first, as `Attachments` has them. */
  readonly attachments: Map<ProjectId, ReadonlyArray<KeptAttachment & { readonly text: string }>>;
  readonly skills: Map<ProjectId, ReadonlyArray<OfferedFile>>;
}
export const makeBeside = (): Beside => ({ attachments: new Map(), skills: new Map() });

export const attachmentCalled = (name: string, text: string, isStored = true): KeptAttachment & { text: string } => ({
  id: AttachmentId.make(crypto.randomUUID()),
  name,
  mimeType: "text/plain",
  size: text.length,
  projectId: null,
  seenOn: null,
  text,
  ...(isStored ? { isStored, link: null } : { isStored, link: null }),
});

const DataHere = Layer.effect(
  DataDirectory,
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    Effect.map(fs.makeTempDirectoryScoped({ prefix: "loft-workspace-" }), (path) => ({ path })),
  ),
);

/** The files of projects and the shell on them as they are, over a store that is given with the layer. */
export const workspaceOver = ({ attachments, skills }: Beside) =>
  ShellLive.pipe(
    Layer.provideMerge(Layer.effect(WorkspaceFiles, makeWorkspaceFiles())),
    Layer.provideMerge(SecretsLive),
    Layer.provideMerge(DataHere),
    Layer.provideMerge(
      Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(SkillFiles, { offeredFiles: (id) => Effect.sync(() => skills.get(id) ?? []) }),
        Layer.mock(Attachments, {
          list: (id) => Effect.sync(() => attachments.get(id) ?? []),
          open: (id) =>
            Effect.sync(() => {
              const text = [...attachments.values()].flat().find((one) => one.id === id)?.text ?? "";
              return { ...ByteSource.fromBytes(utf8(text)), version: id };
            }),
        }),
      ),
    ),
  );
