import { isShownToModels, MAX_SIZE } from "@loft/domain/Attachment";
import type { Attachment } from "@loft/domain/Attachment";
import type { CopyRule } from "@loft/domain/FileSettings";

/**
 * Whether a file that an agent shows is copied, or linked to. Images are, whatever their size, as long as models take
 * them: a conversation without its pictures says little. What nothing can store is always a link.
 */
export const isCopied = (
  file: Pick<Attachment, "mimeType" | "size">,
  rule: CopyRule,
  /** In bytes. */
  upTo: number,
): boolean => {
  if (file.size > MAX_SIZE) {
    return false;
  }
  switch (rule) {
    case "always":
      return true;
    case "never":
      return false;
    case "bySize":
      return file.size <= upTo || isShownToModels(file);
  }
};
