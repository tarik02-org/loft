export const PAGES_SCHEME = "loft-shell";
export const PAGES_ORIGIN = `${PAGES_SCHEME}://pages`;
/** The window for this computer, by the part of the address that only the page itself reads. */
export const COMPUTER_PART = "#computer";
export const COMPUTER_PAGE = `${PAGES_ORIGIN}/${COMPUTER_PART}`;
/** The window with the terms of what the shell is made of. */
export const LICENSES_PART = "#licenses";
export const LICENSES_PAGE = `${PAGES_ORIGIN}/${LICENSES_PART}`;
/** The partition of the shell's own pages, and for asking servers that nobody has opened yet. It is not on the disk. */
export const OWN = "loft-pages";
/** Where a server is asked that is known by this key, or met with it. Not on the disk either, and another one for each key. */
export const metBy = (pin: string): string => `loft-met-${pin}`;
