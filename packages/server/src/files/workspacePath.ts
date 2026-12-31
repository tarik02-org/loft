import { HOME } from "@loft/domain/WorkspaceFile";
import * as PosixPath from "@loft/utils/PosixPath";

/** The full path of what a project keeps on the server, as an agent wrote it. */
export const workspacePath = (path: string): string => PosixPath.normalize(PosixPath.expandHome(path, HOME), HOME);
