import { expect, it } from "vite-plus/test";

import { partsOf } from "./Topic.ts";

it("finds the server and the topic in an address, also of a server below a path", () => {
  expect(partsOf("https://ntfy.sh/my-loft")).toEqual({ server: "https://ntfy.sh/", name: "my-loft" });
  expect(partsOf(" http://nas.local:8080/push/my_loft/ ")).toEqual({
    server: "http://nas.local:8080/push/",
    name: "my_loft",
  });
});

it("finds none where the address has no topic, or is no address of a page", () => {
  const wrong = ["https://ntfy.sh", "https://ntfy.sh/", "ntfy.sh/my-loft", "ftp://ntfy.sh/a", "https://ntfy.sh/a%20b"];
  expect(wrong.map(partsOf)).toEqual(wrong.map(() => undefined));
  expect(partsOf(`https://ntfy.sh/${"a".repeat(65)}`)).toBeUndefined();
});
