import { expect, it } from "vite-plus/test";

import { isHiding } from "./terminalState.ts";

const LINUX = (echo: string, icanon: string) => `speed 38400 baud; rows 32; columns 120; line = 0;
intr = ^C; quit = ^\\; erase = ^?; kill = ^U; eof = ^D;
isig ${icanon} iexten ${echo} echoe echok -echonl -noflsh -tostop echoctl echoke -flusho -extproc
`;
const MACOS = (echo: string, icanon: string) => `speed 9600 baud; 32 rows; 120 columns;
lflags: ${icanon} isig iexten ${echo} echoe echok echoke -echonl echoctl
	-echoprt -altwerase -noflsh -tostop -flusho pendin -nokerninfo
`;

it("knows a terminal that takes a line and does not show it from one that shows it, or that is read key by key", () => {
  for (const said of [LINUX, MACOS]) {
    expect(isHiding(said("-echo", "icanon"))).toBe(true);
    expect(isHiding(said("echo", "icanon"))).toBe(false);
    expect(isHiding(said("-echo", "-icanon"))).toBe(false);
  }
  expect(isHiding("")).toBe(false);
});
