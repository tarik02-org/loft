import { createContext } from "react";

import type { PlaceEntries } from "../web/Entries.ts";
import type { Lines } from "../web/Lines.ts";
import type { Upload } from "../web/upload.ts";

// What the app gives to all that is drawn in it. Plugins read it with the hooks of `web/`, and give nothing here.

export const LinesContext = createContext<Lines | undefined>(undefined);
export const PlaceEntriesContext = createContext<PlaceEntries | undefined>(undefined);
export const UploadContext = createContext<Upload | undefined>(undefined);
