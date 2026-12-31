import type { ZoneId } from "@loft/domain/Zone";
import { createContext } from "react";

/**
 * The keys of the rows that a zone has of what is connected with a service; nothing where all are shown. The service has
 * said it in its `Known`.
 */
export const RowsHereContext = createContext<ReadonlySet<string> | undefined>(undefined);

/**
 * The zone that a page of the settings is shown for, and elsewhere the one that the window shows; none for what holds
 * everywhere, or while all are shown.
 */
export const ZoneHereContext = createContext<ZoneId | undefined>(undefined);
