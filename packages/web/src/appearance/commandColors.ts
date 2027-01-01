import { usePreference } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";

export const useCommandColors = () => usePreference("thread/command-colors", Schema.Boolean, true);
