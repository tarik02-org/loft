import type { ShellWindow } from "@loft/domain/Shell";

/**
 * Where people open this Loft, for links and for services that lead back here. The desktop app may have the page over TLS
 * with a key that no browser knows, so there it is not the address of the page.
 */
export const homeAddress = (): string => {
  // SAFETY: the shell puts it there before the page begins, or nobody does.
  const { loftShell } = window as ShellWindow;
  return loftShell?.address ?? window.location.origin;
};
