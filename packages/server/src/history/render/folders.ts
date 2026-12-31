import { tagged } from "@loft/domain/messageTags";
import type { MessageFolder } from "@loft/domain/Thread";
import * as JsonText from "@loft/utils/JsonText";

import { escaped } from "./outside.ts";

/** The folders that a message is about, as an agent reads of them. */
export const renderFolders = (folders: ReadonlyArray<MessageFolder>): string =>
  tagged("folders", [
    "The person means these folders. You find them there, as nothing of them was sent.",
    ...folders.map(({ path, environment }) => escaped(JsonText.of({ path, at: environment }))),
  ]);
