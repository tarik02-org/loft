import type { SettingsPart } from "@loft/domain/SettingsPart";

import { fromApp } from "../host/appParts.ts";

export interface ModelOptionRowProps {
  /** Of a `ModelTask`. */
  readonly name: string;
  /** What it is on that page. */
  readonly part: SettingsPart;
}

/** The model of a `ModelTask` that holds everywhere, as a row in a section of the settings. */
export const ModelOptionRow = fromApp("ModelOptionRow");

export interface TextOptionRowProps {
  /** `<plugin>/<what>`: settings know it by that, so it stays. */
  readonly name: string;
  readonly part: SettingsPart;
  readonly placeholder?: string;
}

/** Words of the person that hold everywhere, as such a row. The server's half gets them by `option` of `Projects`. */
export const TextOptionRow = fromApp("TextOptionRow");
