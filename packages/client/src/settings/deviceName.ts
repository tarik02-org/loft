// The first that fits: browsers also name those they are made of.
const BROWSERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bElectron\//, "Loft app"],
  [/\bEdgA?\//, "Edge"],
  [/\bOPR\//, "Opera"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:Chrome|CriOS|HeadlessChrome)\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];
const SYSTEMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bAndroid\b/, "Android"],
  [/\b(?:iPhone|iPod)\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bMac OS X\b/, "macOS"],
  [/\bWindows\b/, "Windows"],
  [/\b(?:Linux|X11)\b/, "Linux"],
];

/** `Firefox on Linux`, from what a browser says of itself; the program's own name for others, such as `curl`. */
export function deviceName(userAgent: string): string {
  const find = (names: typeof BROWSERS) => names.find(([pattern]) => pattern.test(userAgent))?.[1];
  const [browser, system] = [find(BROWSERS), find(SYSTEMS)];
  if (browser === undefined) {
    return /^[^/\s]+/.exec(userAgent)?.[0] ?? "Unknown";
  }
  return system === undefined ? browser : `${browser} on ${system}`;
}
