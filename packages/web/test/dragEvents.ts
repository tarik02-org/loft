// What this page has not of dragging: events that say where they are and what they carry, and a picture of it.

class DragEvents extends MouseEvent {
  readonly dataTransfer: DataTransfer | null;
  constructor(type: string, { dataTransfer = null, ...more }: DragEventInit) {
    super(type, more);
    this.dataTransfer = dataTransfer;
  }
}
/** Has the page know them. */
export function haveDrags(): void {
  // What the line in the text is drawn in.
  Object.defineProperty(HTMLElement.prototype, "offsetParent", { get: () => document.body });
  Object.assign(globalThis, { DragEvent: DragEvents });
  Object.assign(DataTransfer.prototype, { setDragImage: () => undefined });
}

const tell = (type: string, on: Element, dataTransfer: DataTransfer): boolean =>
  on.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer }));

/** As Chromium has it until it is let go of: which kinds of data there are, and not what they say. */
const closed = (transfer: DataTransfer): DataTransfer => {
  const seen = new DataTransfer();
  for (const type of transfer.types) {
    seen.setData(type, "");
  }
  return seen;
};

/** Takes something as a browser does that is asked to drag it itself; nothing if the page does not let it. */
export function pickUp(on: Element, pointerType = "mouse") {
  // A picture is dragged by itself, out of a row too, unless it says that it is not.
  const row = on.closest("[draggable=true], img:not([draggable=false])");
  on.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType }));
  const transfer = new DataTransfer();
  if (row instanceof HTMLImageElement) {
    transfer.setData("text/uri-list", row.src);
  }
  if (row === null || !tell("dragstart", row, transfer)) {
    return undefined;
  }
  return {
    /** What a field gets that knows nothing of mentions. */
    text: transfer.getData("text/plain"),
    address: transfer.getData("text/uri-list"),
    over: (target: Element): void => {
      tell("dragover", target, closed(transfer));
    },
    letGo: (target: Element | null): void => {
      if (target !== null) {
        tell("dragover", target, closed(transfer));
        tell("drop", target, transfer);
      }
      tell("dragend", row, transfer);
    },
  };
}

/** The dock shows two tabs beside each other only where it has room for them. */
export function roomInDock(): void {
  const DOCK = "[data-dock] [role=presentation].isolate";
  for (const [side, size] of Object.entries({ clientWidth: 1000, clientHeight: 800 })) {
    const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, side);
    Object.defineProperty(HTMLElement.prototype, side, {
      get(this: HTMLElement): unknown {
        return this.matches(DOCK) ? size : before?.get?.call(this);
      },
    });
  }
}
