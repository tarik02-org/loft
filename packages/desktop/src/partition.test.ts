import { expect, it } from "vite-plus/test";

import { Server } from "./address.ts";
import { partitionOf } from "./partition.ts";

it("has a partition for each server, by the name that ordinary ones have had all along", () => {
  expect(partitionOf(Server.make("https://loft.example.com"))).toBe("persist:https_loft.example.com");
  expect(partitionOf(Server.make("http://nas:4400"))).toBe("persist:http_nas_4400");
  const alike = ["https://[2001:db8::1]", "https://[2001::db8:1]", "https://[2001:db8::1]:8443"];
  expect(new Set(alike.map((address) => partitionOf(Server.make(address)))).size).toBe(alike.length);
});
