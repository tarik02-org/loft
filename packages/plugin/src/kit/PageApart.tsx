import { APART_PATH, FromApart } from "@loft/domain/apart";
import type { ToApart } from "@loft/domain/apart";
import { cn } from "@loft/ui/utils";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect, useEffectEvent, useRef, useState } from "react";

const read = Schema.decodeUnknownOption(FromApart);

const send = (frame: HTMLIFrameElement | null, message: ToApart) => {
  // It has no origin that one could name.
  frame?.contentWindow?.postMessage(message, "*");
};

/** Hears what is told in a frame, until what it answers is called. */
function hearing(frame: HTMLIFrameElement, take: (message: FromApart) => void): () => void {
  const listener = ({ source, data }: MessageEvent<unknown>) => {
    const message = source === frame.contentWindow ? read(data) : Option.none();
    if (Option.isSome(message)) {
      take(message.value);
    }
  };
  window.addEventListener("message", listener);
  return () => {
    window.removeEventListener("message", listener);
  };
}

/** Opens what a link of the page leads to, but only if somebody has just pressed something. */
function openOutside(href: string) {
  const url = URL.canParse(href) ? new URL(href) : undefined;
  if (navigator.userActivation.isActive && url !== undefined && /^(?:https?|mailto):$/.test(url.protocol)) {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

interface FrameProps {
  readonly page: string;
  readonly style: string;
  readonly title: string;
  readonly isShown: boolean;
  readonly top: () => number;
  readonly onScroll: (top: number) => void;
  readonly onDrawn: () => void;
}

function Frame({ page, style, title, isShown, top, onScroll, onDrawn }: FrameProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const take = useEffectEvent((message: FromApart) => {
    if (message._tag === "Ready") {
      send(frame.current, { page, style, top: top(), isPrinted: false });
    } else if (message._tag === "Drawn") {
      onDrawn();
    } else if (message._tag === "Link") {
      openOutside(message.href);
    } else if (isShown) {
      onScroll(message.top);
    }
  });
  useEffect(() => (frame.current === null ? undefined : hearing(frame.current, take)), []);
  return (
    // oxlint-disable-next-line jsx-a11y/iframe-has-title -- `aria-label` names it. A `title` would be drawn by the system, over the page.
    <iframe
      ref={frame}
      sandbox="allow-scripts"
      src={APART_PATH}
      aria-label={title}
      className={cn("absolute inset-0 size-full border-0", !isShown && "invisible")}
    />
  );
}

interface PageApartProps {
  /** All of it: nothing is loaded for it. */
  readonly page: string;
  /** A style sheet that the page finds there. With another one the page is loaded anew: it may have drawn with it. */
  readonly style: string;
  readonly title: string;
  /** How far it is scrolled, in pixels. */
  readonly scroll: { readonly read: () => number | undefined; readonly write: (top: number) => void };
}

/**
 * A page that is not Loft's, such as one that an agent made. Its scripts run, and reach neither Loft nor anything outside.
 * Another page takes its place once it is drawn, and is scrolled as far. To be put into what has a size and a position.
 */
export function PageApart({ page, style, title, scroll }: PageApartProps) {
  const [frames, setFrames] = useState([{ id: 0, page, style }]);
  /** The one that was drawn last. None is, at first. */
  const [drawn, setDrawn] = useState(-1);
  const last = frames.at(-1);
  if (last !== undefined && (last.page !== page || last.style !== style)) {
    setFrames([...frames.filter(({ id }) => id === drawn), { id: last.id + 1, page, style }]);
  }
  return frames
    .filter(({ id }) => id >= drawn)
    .map((one) => (
      <Frame
        key={one.id}
        page={one.page}
        style={one.style}
        title={title}
        isShown={one.id === drawn}
        top={() => scroll.read() ?? 0}
        onScroll={scroll.write}
        onDrawn={() => {
          setDrawn(one.id);
        }}
      />
    ));
}

const PRINTED = "data-printed-apart";

/** Whether there is a print dialog: an app on the home screen of an iPhone or iPad has none, and says nothing of it. */
export const canPrint = (): boolean =>
  !(CSS.supports("-webkit-touch-callout", "none") && window.matchMedia("(display-mode: standalone)").matches);

/** Opens the print dialog of the browser for such a page. */
export function printApart(page: string, style: string) {
  // The last one stays until now: some browsers say that they have printed before they have.
  document.querySelector(`[${PRINTED}]`)?.remove();
  const frame = document.createElement("iframe");
  frame.setAttribute(PRINTED, "");
  frame.setAttribute("sandbox", "allow-scripts allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.src = APART_PATH;
  // As wide as a sheet of A4, for what measures itself as it is loaded. It is within the window, and only cannot be seen:
  // browsers let a page outside of it draw hardly anything.
  frame.style.cssText =
    "position: fixed; inset: 0 auto auto 0; width: 794px; height: 1123px; opacity: 0; pointer-events: none; z-index: -1";
  hearing(frame, (message) => {
    if (message._tag === "Ready") {
      send(frame, { page, style, top: 0, isPrinted: true });
    }
  });
  document.body.append(frame);
}
