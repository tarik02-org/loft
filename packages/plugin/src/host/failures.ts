import { createContext } from "react";

/** Tells a person what did not work, and why, wherever they are by then: `The project was not renamed`. */
export type TellFailure = (failed: string, reason: unknown) => void;

export const FailuresContext = createContext<TellFailure | undefined>(undefined);
