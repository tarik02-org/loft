import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { isValidElement, Suspense, useEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";

import { textOf } from "#/base/nodeText.ts";
import { closeTips, ROW_TIPS, TIPS } from "#/base/tips.ts";
import type { Said, TipSide } from "#/base/tips.ts";
import { TooltipPopup } from "#/base/tooltip.tsx";

// Tooltips in place of the browser's `title`, which the system draws: late, white in the dark, and over what is below.
// The provider lets only one show, whether or not it follows the pointer.

const WAIT_MILLISECONDS = 500;

const SAID = "data-tip";
const CUT = "data-tip-when-cut";
/** The details of a thread are open beside the page, and take nothing from it. */
const POPUPS = ["[role=menu]", "[role=listbox]", "[data-slot=popover-popup]"].map((one) => `${one}[data-open]`).join();

/** Whether a text is not all in sight: it is cut, or only for screen readers, which makes it a pixel wide. */
const hides = (element: Element, said: string): boolean =>
  element.clientWidth <= 1
    ? said !== "" && element.textContent.trim() === said
    : (element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight + 1) &&
      getComputedStyle(element).overflow !== "visible";

function maySay(trigger: Element): boolean {
  // The last one lies over the others. What is in it may speak, and what is behind it may not. Some are of a page that is
  // only kept.
  const popup = [...document.querySelectorAll(POPUPS)].findLast((one) => one.checkVisibility());
  if (popup !== undefined && !popup.contains(trigger)) {
    return false;
  }
  const said = trigger.getAttribute(SAID) ?? "";
  // Nobody needs to be told what is there to read.
  const repeats = trigger.hasAttribute(CUT) || (said !== "" && trigger.textContent.trim() === said);
  return !repeats || [trigger, ...trigger.querySelectorAll("*")].some((element) => hides(element, said));
}

/** At the height of what it is about, and beside the whole list that this is in. */
const besideList = (trigger: Element) => ({
  getBoundingClientRect: () => {
    const { top, height } = trigger.getBoundingClientRect();
    const { left, width } = (
      trigger.closest("[data-slot=popover-popup], [data-slot=menu-popup]") ?? trigger
    ).getBoundingClientRect();
    return new DOMRect(left, top, width, height);
  },
});

function CloseRowTip() {
  useEffect(() => {
    ROW_TIPS.close();
  }, []);
  return null;
}

/** The tips around the app. Only the previews of rows follow the pointer. */
export function Tips({ children }: { readonly children: ReactNode }) {
  const [trigger, setTrigger] = useState<Element>();
  /** Whether a person goes from one thing to the next. A focus that comes back as something closed asks for nothing. */
  const isTabbing = useRef(false);
  const isDragging = useRef(false);
  useEffect(() => {
    // It would stay where its element was.
    document.addEventListener("scroll", closeTips, { capture: true, passive: true });
    const onKeyDown = ({ key }: KeyboardEvent) => {
      isTabbing.current = key === "Tab" || key.startsWith("Arrow");
      closeTips();
    };
    document.addEventListener("keydown", onKeyDown, { capture: true });
    const onDrag = () => {
      isDragging.current = true;
      closeTips();
    };
    // The end of it is not told where what was dragged is gone, but nothing else is told of the pointer before.
    const onPointer = () => {
      isDragging.current = false;
    };
    document.addEventListener("dragstart", onDrag, { capture: true });
    document.addEventListener("pointermove", onPointer, { capture: true, passive: true });
    return () => {
      document.removeEventListener("dragstart", onDrag, { capture: true });
      document.removeEventListener("pointermove", onPointer, { capture: true });
      document.removeEventListener("scroll", closeTips, { capture: true });
      document.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, []);
  const onOpenChange: TooltipPrimitive.Root.Props["onOpenChange"] = (open, details) => {
    if (open && details.trigger !== undefined) {
      if (!isDragging.current && maySay(details.trigger) && (details.reason !== "trigger-focus" || isTabbing.current)) {
        setTrigger(details.trigger);
      } else {
        details.cancel();
      }
    }
  };
  return (
    <TooltipPrimitive.Provider delay={WAIT_MILLISECONDS}>
      {children}
      <TooltipPrimitive.Root handle={TIPS} disableHoverablePopup onOpenChange={onOpenChange}>
        {({ payload }) => (
          <TooltipPopup
            side={payload?.side ?? "top"}
            anchor={payload?.isBesideList === true && trigger !== undefined ? besideList(trigger) : undefined}
          >
            <div className="whitespace-pre-line">{payload?.says}</div>
          </TooltipPopup>
        )}
      </TooltipPrimitive.Root>
      <TooltipPrimitive.Root handle={ROW_TIPS} trackCursorAxis="x" disableHoverablePopup onOpenChange={onOpenChange}>
        {({ payload }) =>
          payload?.says === undefined ? (
            <CloseRowTip />
          ) : (
            <Suspense fallback={null}>
              <TooltipPopup row={trigger} side={payload.side}>
                {payload.says}
              </TooltipPopup>
            </Suspense>
          )
        }
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}

interface TipProps {
  /** Without it there is no tooltip, and the element stays the same one. */
  readonly says: ReactNode;
  /** Where nothing is that somebody is about to click. */
  readonly side?: TipSide;
  /** Follow the pointer along the row without crossing either edge. */
  readonly fitRow?: boolean;
  /** For rows of a list in a popup: beside all of it, and not over the next row. */
  readonly isBesideList?: boolean;
  /** Only while its text does not fit. What says the same as the text is so without it. */
  readonly whenCut?: boolean;
  /** The element that it is about. */
  readonly children: ReactElement<{ readonly "aria-label"?: string | undefined }>;
}

/** Says something of an element while the pointer or the focus of the keyboard rests on it. Touch has none. */
export function Tip({ says, side = "top", fitRow = false, isBesideList = false, whenCut = false, children }: TipProps) {
  const isNothing = says === undefined || says === null || says === "";
  // Screen readers read a text that is cut whole, and need not hear a label twice.
  const isKnown = whenCut || says === children.props["aria-label"] || says === textOf(children).trim();
  const payload: Said = { says, side, isBesideList };
  if (fitRow) {
    return (
      <RowTip payload={payload} disabled={isNothing}>
        {children}
      </RowTip>
    );
  }
  return (
    <TooltipPrimitive.Trigger
      handle={TIPS}
      payload={payload}
      disabled={isNothing}
      render={children}
      {...{ [SAID]: typeof says === "string" ? says : "", ...(whenCut ? { [CUT]: "" } : {}) }}
      aria-description={typeof says === "string" && !isNothing && !isKnown ? says : undefined}
    />
  );
}

function RowTip({
  payload,
  disabled,
  children,
}: {
  readonly payload: Said;
  readonly disabled: boolean;
  readonly children: TipProps["children"];
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <>
      <TooltipPrimitive.Trigger
        handle={ROW_TIPS}
        payload={payload}
        disabled={disabled}
        render={children}
        onPointerEnter={({ pointerType }) => setHovered(pointerType === "mouse")}
        onPointerLeave={() => setHovered(false)}
      />
      {hovered && !disabled && (
        <Suspense fallback={null}>
          <div hidden>{payload.says}</div>
        </Suspense>
      )}
    </>
  );
}

/** For parts that take a `title` as elements do: it is said in our way. */
export const titled = (element: ReactElement, props: { readonly title?: string | undefined }): ReactElement =>
  "title" in props && isValidElement<TipProps["children"]["props"]>(element) ? (
    <Tip says={props.title}>{element}</Tip>
  ) : (
    element
  );
