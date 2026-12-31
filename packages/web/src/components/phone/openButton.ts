import { createContext } from "react";
import type { ReactNode } from "react";

/** For the head of a thread: the button to what is open beside it, which draws tabs, and those draw threads. */
export const OpenButtonContext = createContext<ReactNode>(null);
