import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import { flushSync } from "react-dom";

import { moveFold, stopFold } from "#/motion/foldMotion.ts";
import { cn } from "#/base/utils.ts";

interface FoldProps extends Omit<ComponentProps<"div">, "ref"> {
  readonly open: boolean;
  /** A CSS height of which the beginning is shown while it is folded. Without it nothing is there then. */
  readonly folded?: string;
  /** Unfolds as it comes, as what somebody is to notice. */
  readonly arrives?: boolean;
  /** What stood here when the fold was not there yet: it begins open with that, and folds. */
  readonly leaving?: ReactNode;
  /** Lies over other things, so nothing makes room for it: it only appears and goes. */
  readonly lies?: boolean;
}

/**
 * What unfolds and folds. While it folds it still shows what it had, so whoever uses it may have nothing for it any more.
 * What is open from the beginning is there at once.
 */
export function Fold({
  open,
  folded,
  arrives = false,
  leaving,
  lies = false,
  className,
  style,
  children,
  ...props
}: FoldProps) {
  const element = useRef<HTMLDivElement>(null);
  /** What the last motion led to; `undefined` if it was cut off. */
  const before = useRef<boolean | undefined>(open ? !arrives : leaving !== undefined);
  const attach = useCallback((node: HTMLDivElement) => {
    element.current = node;
    return () => {
      element.current = null;
      if (stopFold(node)) {
        // While developing, React takes what it has drawn away once and puts it back: the motion begins again then.
        before.current = undefined;
      }
    };
  }, []);
  const isLeaving = !open && leaving !== undefined;
  /** Whether the next motion is what it began with, which nobody has pressed. */
  const isByItself = useRef(isLeaving);
  const [last, setLast] = useState({
    open: open || isLeaving,
    children: isLeaving ? leaving : children,
    isFolding: false,
  });
  if (open ? !last.open || last.children !== children : last.open) {
    setLast({ open, children: open ? children : last.children, isFolding: !open });
  }
  useLayoutEffect(() => {
    if (before.current === open || element.current === null) {
      return;
    }
    before.current = open;
    const end = () => {
      setLast((now) => (now.isFolding ? { ...now, isFolding: false } : now));
    };
    const isMoving = moveFold(element.current, {
      isOpening: open,
      folded: folded ?? "0px",
      lies,
      isByItself: isByItself.current && !open,
      onEnd: () => {
        flushSync(end);
      },
    });
    isByItself.current = false;
    if (!isMoving) {
      end();
    }
  }, [open, folded, lies]);
  const isFolding = !open && last.isFolding;
  if (!open && !isFolding && folded === undefined) {
    return null;
  }
  return (
    <div
      {...props}
      ref={attach}
      data-fold={open ? "open" : isFolding ? "folding" : "folded"}
      // What goes away is not to be reached any more.
      inert={isFolding && folded === undefined}
      className={cn(!lies && "data-folding:overflow-y-clip", className)}
      style={open || isFolding ? style : { ...style, maxHeight: folded, overflowY: "clip" }}
    >
      {open || folded !== undefined ? children : last.children}
    </div>
  );
}
