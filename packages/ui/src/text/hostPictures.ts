import { createContext } from "react";

import type { NamedPicture } from "#/page/pictures.ts";

/** What a text from a service has of pictures that the browser cannot get from there itself, as it is not signed in. */
export interface HostPictures {
  /** Where one is instead; nothing for all others, which stay as they are. */
  readonly picture: (address: string) => HostPicture | undefined;
  /** The same for a bare address that stands for a video. */
  readonly video: (address: string) => HostPicture | undefined;
  /** Opens one in a tab. */
  readonly openTab: (picture: HostPicture) => void;
}
export interface HostPicture extends NamedPicture {
  /** The one in the text, in full: a link leads there if it can't be shown. */
  readonly page: string;
  readonly isVideo: boolean;
  /** The size that somebody wrote for it: `220`, `50%`. */
  readonly width?: string;
  readonly height?: string;
}
/** None in a text that is of no service. */
export const HostPicturesContext = createContext<HostPictures | undefined>(undefined);
