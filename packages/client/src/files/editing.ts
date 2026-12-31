import { EditedText, placeKey } from "@loft/domain/FilePlace";
import type { FileAddress } from "@loft/domain/FilePlace";

// What a person makes of the text of a file, until it is saved.

export const FileDraft = EditedText;
export type FileDraft = EditedText;

export const fileDraftName = ({ place, path }: FileAddress): string => `file ${placeKey(place)}/${path}`;
