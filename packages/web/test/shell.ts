import type { ShellBridge } from "@loft/domain/Shell";

const listen = () => () => undefined;

export const bridge: ShellBridge = {
  tell: () => undefined,
  follow: listen,
  swipesHistory: true,
  heedRefusals: listen,
  heedComputer: listen,
  heedMenus: listen,
  heedDesktop: listen,
  pathOf: () => "",
  give: async () => ({ _tag: "NotGiven", why: "No file" }),
  takeBack: async () => ({ _tag: "NotTaken", why: "No file" }),
};
