// Runs in the empty page of `apartRoute.ts`, and writes into it what the app gives. It goes on beside the page that stands
// there then, which may do with it what it likes: nothing that it tells the app lets anybody do more.

const tell = (message) => parent.postMessage(message, "*");

function hear({ source, data }) {
  if (source === parent && parent !== window) {
    write(data);
  }
}

/** Within the page a link goes where it leads. No other one may take the place of the page. */
function press(event) {
  const link = event.composedPath().find((one) => one instanceof Element && one.matches("a, area"));
  const href = link?.getAttribute("href") ?? link?.getAttribute("xlink:href") ?? "#";
  if (event.defaultPrevented || href.startsWith("#")) {
    return;
  }
  event.preventDefault();
  tell({ _tag: "Link", href });
}

let isTelling = false;
function scrolled() {
  if (!isTelling) {
    isTelling = true;
    requestAnimationFrame(() => {
      isTelling = false;
      tell({ _tag: "Scrolled", top: document.scrollingElement?.scrollTop ?? 0 });
    });
  }
}

/**
 * Fingers scroll, and do not enlarge all of Loft with the page: what Loft says of that ends at the frame. A page that takes
 * fingers itself says otherwise.
 */
const HELD = ":where(*) { touch-action: pan-x pan-y }";
/** The same where Safari passes over it, and for the pinch of a trackpad: `web/src/host/zoom.ts`. */
function holdZoom() {
  if (CSS.supports("-webkit-touch-callout", "none")) {
    addEventListener("gesturestart", (event) => event.preventDefault(), { passive: false });
  }
}

function write({ page, style, top, isPrinted }) {
  // Takes away all that listens here, so the next page needs another frame.
  document.open();
  addEventListener("click", press);
  addEventListener("scroll", scrolled, { passive: true });
  holdZoom();
  addEventListener("load", () => {
    document.scrollingElement?.scrollTo({ top, behavior: "instant" });
    tell({ _tag: "Drawn" });
    if (isPrinted) {
      // Once what the page draws in its next frame is there too.
      requestAnimationFrame(() => requestAnimationFrame(() => print()));
    }
  });
  // What comes behind this is still read as a whole page: its own `<html>` and `<head>` are taken into these.
  document.write("<!doctype html><style></style>");
  document.querySelector("style").textContent = `${HELD}\n${style}`;
  document.write(page);
  document.close();
}

addEventListener("message", hear);
// Not before, or the end of loading this one could be taken for that of the page.
addEventListener("load", () => tell({ _tag: "Ready" }));
