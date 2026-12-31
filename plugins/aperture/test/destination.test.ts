import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { WebAddress } from "../src/Browser.ts";
import { destinationOf } from "../src/client/destination.ts";

const isWebAddress = Schema.is(WebAddress);

it("takes addresses as people write them", () => {
  expect(destinationOf("example.com")).toEqual({ url: "https://example.com", title: "Open example.com" });
  expect(destinationOf(" https://example.com/a?b=c#d ")?.url).toBe("https://example.com/a?b=c#d");
  expect(destinationOf("docs.example.co.uk/guide")?.url).toBe("https://docs.example.co.uk/guide");
  // Nobody has a certificate for these.
  expect(destinationOf("localhost:3000/x")?.url).toBe("http://localhost:3000/x");
  expect(destinationOf("192.168.1.10")?.url).toBe("http://192.168.1.10");
  expect(destinationOf("nas:8080")?.url).toBe("http://nas:8080");
});

it("searches the web for anything else", () => {
  expect(destinationOf("what is a browser?")).toEqual({
    url: "https://www.google.com/search?q=what%20is%20a%20browser%3F",
    title: "Search the web for “what is a browser?”",
  });
  expect(destinationOf("loft")?.title).toBe("Search the web for “loft”");
  expect(destinationOf("  ")).toBeUndefined();
});

it("opens nothing but the web, whatever is pasted", () => {
  for (const typed of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "chrome://settings"]) {
    expect(destinationOf(typed)?.url).toMatch(/^https:\/\/www\.google\.com\/search\?q=/);
    expect(isWebAddress(typed)).toBe(false);
  }
  expect(isWebAddress("https://example.com/")).toBe(true);
});
