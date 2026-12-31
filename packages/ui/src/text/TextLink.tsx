import { createContext, useContext } from "react";
import type { MouseEvent, ReactNode } from "react";

import { OPENS_HERE } from "#/text/opens.ts";
import { Tip } from "#/base/Tip.tsx";
import { cn } from "#/base/utils.ts";

/** A page that the app shows itself. */
export interface KnownPage {
  readonly icon: ReactNode;
  /** In place of an address that nobody gave a name. It has to stay the same, or lines would jump. */
  readonly name?: string | undefined;
  /** Whether that name is an ID, which is written as code. */
  readonly isId?: boolean | undefined;
  /** All that is known of it now, on hover. */
  readonly title?: string | undefined;
  /** Without it, the browser opens the page as any other. */
  readonly open?: (() => void) | undefined;
}

/** Draws something with the page that an address is of, if the app knows that. */
export type RenderLink = (address: string, draw: (page: KnownPage | undefined) => ReactNode) => ReactNode;
export const LinkContext = createContext<RenderLink>((_address, draw) => draw(undefined));

type Press = Pick<MouseEvent, "ctrlKey" | "metaKey" | "shiftKey" | "preventDefault" | "stopPropagation">;

/** What a press does on a link to a page that the app knows. With these keys a browser opens one of its own, as always. */
export function pressLink(event: Press, open: () => void): void {
  if (event.ctrlKey || event.metaKey || event.shiftKey) {
    return;
  }
  event.preventDefault();
  // It may be in a row that unfolds.
  event.stopPropagation();
  open();
}

/** Whether a text is only the address that it leads to. */
export function isBare(text: string, address: string): boolean {
  const [shown, whole] = [URL.parse(text), URL.parse(address)];
  return shown !== null && whole !== null && shown.href === whole.href;
}

interface TextLinkProps {
  readonly address: string;
  /** The words of `children`. */
  readonly text: string;
  readonly title?: string | undefined;
  readonly children: ReactNode;
}

/**
 * A link in a text. Its address is always the real one, for copying and for the browser; only what a press does differs,
 * and what stands before it.
 */
export function TextLink({ address, text, title, children }: TextLinkProps) {
  const render = useContext(LinkContext);
  return render(address, (page) => {
    const open = page?.open;
    return (
      <Tip says={page?.title ?? title}>
        <a
          href={address}
          target="_blank"
          rel="noreferrer"
          {...(open === undefined
            ? {}
            : {
                ...OPENS_HERE,
                onClick: (event: MouseEvent) => {
                  pressLink(event, open);
                },
              })}
          className={cn(page !== undefined && "relative ps-[1.2em]")}
        >
          {page !== undefined && (
            // In room of its own, so that no line ends between it and the words, and it can change without moving them.
            <span
              aria-hidden
              className="absolute start-0 top-0 inline-flex h-[1.25em] w-[1em] items-center select-none [&_svg]:size-[1em]"
            >
              {page.icon}
            </span>
          )}
          {page?.name === undefined || !isBare(text, address) ? (
            children
          ) : page.isId === true ? (
            <code>{page.name}</code>
          ) : (
            page.name
          )}
        </a>
      </Tip>
    );
  });
}
