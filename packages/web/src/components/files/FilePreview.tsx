import { FileView } from "@loft/ui/FileView";
import type { FileViewProps } from "@loft/ui/FileView";

import { useFileContent } from "@loft/client/files/fileContent";
import type { FileOf } from "@loft/client/files/fileContent";

/** What is in a file, for a look at it. */
export function FilePreview({ kept, ...file }: FileOf & Pick<FileViewProps, "kept">) {
  return <FileView path={file.path} content={useFileContent(file)} kept={kept} />;
}
