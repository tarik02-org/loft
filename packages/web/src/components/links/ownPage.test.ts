import { expect, it } from "vite-plus/test";

import { pluginRowAt } from "./ownPage.ts";

const ADDRESS = "https://loft.example.com/pages/problems?row=linter";

it("takes an address for the thing of a plugin only if nothing was pasted with it", () => {
  expect(pluginRowAt(ADDRESS)).toEqual({ origin: "https://loft.example.com", plugin: "problems", id: "linter" });
  expect(pluginRowAt(`${ADDRESS}\n# Please mend it`)).toBeUndefined();
});
