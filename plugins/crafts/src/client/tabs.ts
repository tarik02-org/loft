import { FileAddress } from "@loft/domain/FilePlace";
import { tabOf } from "@loft/plugin/client/Tab";

import { PLUGIN } from "../topics.ts";

/** A file as a page. */
export const CRAFT_TAB = tabOf({
  plugin: PLUGIN,
  name: "craft",
  params: FileAddress,
  isOffered: true,
});
