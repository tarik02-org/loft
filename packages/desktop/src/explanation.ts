import * as PercentCode from "@loft/utils/PercentCode";
import * as Option from "effect/Option";

import { PAGES_SCHEME } from "./pages.ts";

// What a window has in place of a page that keeps dying. It is all in its address, so that it needs neither a server nor
// the files of the shell, and it has no script: its links lead nowhere, and the shell hears that somebody follows them.

export const RELOAD = `${PAGES_SCHEME}://reload/`;
export const OTHER_SERVER = `${PAGES_SCHEME}://other-server/`;

// The colors are those of the theme "Rafter".
const STYLE = `
  :root {
    color-scheme: light dark;
    background: light-dark(oklch(97% 0.007 196), oklch(12% 0.014 196));
    color: light-dark(oklch(13% 0.0117 196), oklch(97% 0.0058 196));
    font: 14px/1.5 system-ui, sans-serif;
  }
  body {
    box-sizing: border-box;
    display: grid;
    place-content: center;
    min-height: 100vh;
    margin: 0;
    padding: 48px 24px;
    text-align: center;
  }
  body::before {
    content: "";
    position: fixed;
    inset: 0 0 auto;
    height: 36px;
    -webkit-app-region: drag;
  }
  h1 { margin: 0; font-size: 16px; font-weight: 600; }
  p {
    max-width: 44ch;
    margin: 8px 0 20px;
    color: light-dark(oklch(37% 0.0117 196), oklch(82% 0.0093 196));
  }
  nav { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
  a {
    padding: 6px 14px;
    border: 1px solid light-dark(oklch(20% 0.014 196 / 20%), oklch(100% 0 0 / 16%));
    border-radius: 2px;
    color: inherit;
    text-decoration: none;
  }
  a:first-child {
    border-color: transparent;
    background: light-dark(oklch(46% 0.098 163), oklch(75% 0.15 163));
    color: light-dark(oklch(100% 0 0), oklch(14% 0.02 163));
  }
  a:hover { opacity: 0.85; }
  a:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
`;

const START = "data:text/html;charset=utf-8,";

/** The address of the explanation for the page at `address`. */
export const explain = (address: string, hasOtherServer: boolean): string =>
  `${START}${PercentCode.encode(`<!doctype html>
<html lang="en">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Loft</title>
<style>${STYLE}</style>
<h1>This page keeps crashing</h1>
<p>Loft reloaded it a few times, and it crashed again each time. If reloading doesn't help, restart the app.</p>
<nav><a href="${RELOAD}">Reload</a>${hasOtherServer ? `<a href="${OTHER_SERVER}">Open another server</a>` : ""}</nav>
</html>`)}#${PercentCode.encode(address)}`;

/** Where the page is that an explanation is for; nothing for any other address. */
export const explainedBy = (address: string): string | undefined =>
  address.startsWith(START)
    ? Option.getOrUndefined(PercentCode.decode(address.slice(address.indexOf("#") + 1)))
    : undefined;
