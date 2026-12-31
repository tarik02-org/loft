import { isValidElement } from "react";

import { around } from "./elementAt.ts";

type Code = (...given: ReadonlyArray<never>) => unknown;

/** What React keeps of an element or a component, as far as it is read here. */
interface Fiber {
  readonly type: FiberType;
  readonly return: Fiber | null;
  readonly child: Fiber | null;
  readonly sibling: Fiber | null;
  /** The other one of the two that React keeps of each: one is drawn, and the other is from before. */
  readonly alternate: Fiber | null;
  readonly memoizedProps: Props | null;
  readonly stateNode: unknown;
}
/** A component may be wrapped, by `memo` and `forwardRef`. What is no component is a text, a symbol, or nothing. */
type FiberType = Code | string | symbol | null | { readonly type?: FiberType; readonly render?: FiberType };
export type Props = Readonly<Record<string, unknown>>;

export interface Component {
  readonly code: Code;
  readonly props: Props;
  /** The element was given to it as its child, such as a button that has a tip: another one, further out, has drawn that. */
  readonly isWrapper: boolean;
}

const codeOf = (type: FiberType | undefined): Code | undefined => {
  if (typeof type === "function") {
    return type;
  }
  return typeof type === "object" && type !== null ? codeOf(type.type ?? type.render) : undefined;
};

/** What is not drawn by React, such as a text in an editor, belongs to the nearest element around it that is. */
function fiberOf(element: Element | undefined): Fiber | null {
  if (element === undefined) {
    return null;
  }
  // SAFETY: React puts what it keeps there under such a name, and nobody else does.
  const kept = Object.entries(element as Element & Readonly<Record<string, Fiber>>);
  const [, fiber] = kept.find(([name]) => name.startsWith("__reactFiber$")) ?? [];
  return fiber ?? fiberOf(around(element));
}

/** All that an element is drawn in, itself first, by what React knows on it. That may be of the render before, each for itself. */
function knownAround(element: Element): ReadonlyArray<Fiber> {
  const known = new Array<Fiber>();
  for (let fiber = fiberOf(element); fiber !== null; fiber = fiber.return) {
    known.push(fiber);
  }
  return known;
}

/** Which of its two is drawn: the one that hangs below what is drawn around it. */
function drawnIn(outer: Fiber | undefined, fiber: Fiber): Fiber {
  if (outer === undefined) {
    // SAFETY: the outermost is the root, and that is what React keeps there. One that was taken off the page has none.
    return (fiber.stateNode as { readonly current?: Fiber } | null)?.current ?? fiber;
  }
  for (let one = outer.child; one !== null; one = one.sibling) {
    if (one === fiber || one === fiber.alternate) {
      return one;
    }
  }
  return fiber;
}

/** Whether one of these is what somebody gave it to hold. What is handed on may have more props by then. */
const holds = ({ children }: Props, inside: ReadonlyArray<Fiber>): boolean =>
  [children]
    .flat(Infinity)
    .filter((child) => isValidElement<Props>(child))
    .some(({ type, props }) =>
      inside.some((fiber) => fiber.type === type && fiber.memoizedProps?.["className"] === props["className"]),
    );

/** What an element is drawn in as it is now, itself first. */
function drawnAround(element: Element): ReadonlyArray<Fiber> {
  const drawn = new Array<Fiber>();
  for (const fiber of knownAround(element).toReversed()) {
    drawn.push(drawnIn(drawn.at(-1), fiber));
  }
  return drawn.toReversed();
}

/** The components that an element is in, the innermost first. */
export function componentsAround(element: Element): ReadonlyArray<Component> {
  const found = new Array<Component>();
  const inside = new Array<Fiber>();
  for (const fiber of drawnAround(element)) {
    const code = codeOf(fiber.type);
    const props = fiber.memoizedProps ?? {};
    if (code !== undefined) {
      found.push({ code, props, isWrapper: holds(props, inside) });
    }
    inside.push(fiber);
  }
  return found;
}
