import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { onLook } from "#/page/appearance.ts";
import { onResize } from "#/page/onResize.ts";
import { addressOf, colorsOf, pictureOf } from "#/text/diagramPicture.ts";
import { drawDiagram } from "#/text/drawDiagram.ts";
import type { Outcome } from "#/text/drawDiagram.ts";

const valueOnPage = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const colorsOnPage = () => colorsOf(valueOnPage);
const fontOnPage = () => valueOnPage("--font-sans");
const sizeOnPage = () => Number.parseFloat(valueOnPage("--font-size-prose")) || 14;

type Shown =
  | { readonly _tag: "Waiting" }
  | { readonly _tag: "Refused" }
  | {
      readonly _tag: "Picture";
      readonly url: string;
      readonly says: string;
      readonly width: number;
      readonly height: number;
    };

/**
 * The picture of a diagram, as wide as there is room for it in an element, and in what the page wears. Nothing is drawn
 * of one that is still written.
 */
export function useDiagram(source: string, isWhole: boolean) {
  const element = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const { current } = element;
    if (current === null) {
      return undefined;
    }
    const look = () => {
      setWidth(current.clientWidth);
    };
    look();
    return onResize([current], look);
  }, []);

  const font = useSyncExternalStore(onLook, fontOnPage);
  const size = useSyncExternalStore(onLook, sizeOnPage);
  const colors = useSyncExternalStore(onLook, colorsOnPage);

  const [outcome, setOutcome] = useState<Outcome>();
  const hasOne = useRef(false);
  useLayoutEffect(() => {
    if (!isWhole || width === 0) {
      return undefined;
    }
    return drawDiagram({ source, width, font, size }, hasOne.current, (next) => {
      hasOne.current = true;
      setOutcome(next);
    });
  }, [source, isWhole, width, font, size]);

  const shown = useMemo((): Shown => {
    if (!isWhole || outcome === undefined) {
      return { _tag: "Waiting" };
    }
    if (outcome._tag === "Refused") {
      return outcome;
    }
    const { drawn, fonts } = outcome;
    return {
      _tag: "Picture",
      url: addressOf(pictureOf(drawn, `${fonts}svg{${colors}background:${valueOnPage("--code-background")}}`)),
      says: drawn.says,
      width: drawn.width,
      height: drawn.height,
    };
  }, [isWhole, outcome, colors]);
  return { element, shown };
}
