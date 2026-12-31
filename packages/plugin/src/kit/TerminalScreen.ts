import type { TerminalId } from "@loft/domain/Terminal";

import { fromApp } from "../host/appParts.ts";

export interface TerminalScreenProps {
  /** One of `Terminals` on the server. For another one, give the screen another `key` with it. */
  readonly terminalId: TerminalId;
  /** What it says below what was printed, if the server lost it. */
  readonly whenLost: string;
  /** Its program has ended, now or before it was shown. */
  readonly onEnd: () => void;
}

/** The app's own terminal, with its keys on a phone. */
export const TerminalScreen = fromApp("TerminalScreen");
