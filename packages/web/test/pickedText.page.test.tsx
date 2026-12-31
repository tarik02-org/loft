import { draw } from "./draw.ts";

import { ValueFields } from "@loft/plugin/kit/CredentialValue";
import { describe } from "@loft/plugin-picker/web/describe";
import { CopyButton } from "@loft/ui/parts";
import { Tips } from "@loft/ui/Tip";
import * as Effect from "effect/Effect";
import { useState } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

const PASSWORD = "low tide at seven";

const shown = (element: Element | null): Element => {
  if (element === null) {
    throw new Error("It is not on the page");
  }
  return element;
};
/** What an agent gets of an element. The page is not built, so components go by the names that they have. */
const toldOf = (element: Element | null) =>
  Effect.runPromise(describe(shown(element), { placeOf: () => Effect.undefined })).then(
    ({ title, text }) => `${title}\n${text}`,
  );

it("tells no password that a component hands on", async () => {
  const { place } = draw(
    <Tips>
      <CopyButton text={PASSWORD} label="Copy" words="Copy" size="default" variant="default" />
    </Tips>,
  );
  const told = await toldOf(place.querySelector("button"));
  expect(told).toMatch(/<CopyButton label="Copy" size="default" variant="default">/);
  expect(told).not.toContain(PASSWORD);
});

it("tells that a field for a secret is filled, and not with what", async () => {
  const { place } = draw(<ValueFields kind="secret" entered={PASSWORD} />);
  const field = shown(place.querySelector("textarea"));
  for (const one of [field, place]) {
    const told = await toldOf(one);
    expect(told).toContain('- textbox "Value" [filled]');
    expect(told).not.toContain(PASSWORD);
  }
});

it("takes what is written in a field for the name of nothing around it", async () => {
  const { place } = draw(
    <>
      <button type="button">
        Rename <input type="text" defaultValue={PASSWORD} />
      </button>
      <label>
        Tide <textarea defaultValue={PASSWORD} />
      </label>
      <label>
        / <input aria-label="Search the harbour" placeholder="Anything" />
      </label>
      <section aria-labelledby="berth">
        <span id="berth">
          Berth <input defaultValue={PASSWORD} />
        </span>
      </section>
      <textarea defaultValue={PASSWORD} />
    </>,
  );
  const told = await toldOf(place);
  expect(told).toContain('- button "Rename"');
  expect(told).toContain('- textbox "Tide" [filled]');
  expect(told).toContain('- textbox "Search the harbour"');
  expect(told).toContain('- region "Berth"');
  expect(told).not.toContain(PASSWORD);
});

it("tells nothing of a message that is being written, also where a part of it is picked", async () => {
  const { place } = draw(<div />);
  place.innerHTML = `<div contenteditable="true" role="textbox" aria-label="Reply"><p>${PASSWORD}</p></div>`;
  const told = await toldOf(place);
  expect(told).toContain('- textbox "Reply" [filled]');
  expect(told).not.toContain(PASSWORD);
  expect(await toldOf(place.querySelector("p"))).not.toContain(PASSWORD);
});

const Buoy = ({ depth }: { readonly depth: number }) => <b>{depth}</b>;
function Harbour() {
  const [depth, setDepth] = useState(0);
  return (
    <button
      type="button"
      onClick={() => {
        setDepth(depth + 1);
      }}
    >
      deep <Buoy depth={depth} />
    </button>
  );
}

it("has the props that are drawn now, and not those from before", async () => {
  const { place } = draw(<Harbour />);
  const seen = new Array<string | undefined>();
  for (const _ of [0, 1, 2, 3, 4, 5]) {
    seen.push(/<Buoy depth=\{(\d)\}>/.exec(await toldOf(place.querySelector("b")))?.[1]);
    flushSync(() => {
      place.querySelector("button")?.click();
    });
  }
  expect(seen).toEqual(["0", "1", "2", "3", "4", "5"]);
});

it("finds its way to what is in a shadow, whatever else is in there", async () => {
  const { place } = draw(<div />);
  const host = document.createElement("section");
  place.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = "<style></style><pre><span>one</span><span>two</span></pre>";
  const told = await toldOf(shadow.querySelector("span:last-child"));
  const selector = /selector: .* >>> (.*)/.exec(told)?.[1] ?? "";
  expect(shadow.querySelectorAll(selector)).toHaveLength(1);
  expect(shadow.querySelector(selector)?.textContent).toBe("two");
  expect(await toldOf(shadow.querySelector("pre"))).toContain(">>> pre");
});

it("names what this page was built from, whatever the server has by now", async () => {
  const { place } = draw(<b>Pier</b>);
  expect(await toldOf(place.querySelector("b"))).not.toContain("built from");
  const built = document.createElement("meta");
  built.name = "loft-commit";
  built.content = "c0ffee1";
  document.head.append(built);
  expect(await toldOf(place.querySelector("b"))).toContain("app built from commit: c0ffee1");
  built.remove();
});
