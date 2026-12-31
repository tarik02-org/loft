import { draw } from "./draw.ts";

import { Tips } from "@loft/ui/Tip";
import { LinkContext, TextLink } from "@loft/ui/TextLink";
import { expect, it } from "vite-plus/test";

const PAGE = "https://acme.atlassian.net/wiki/spaces/TIDE/pages/123/Tides";

/** Whether a press on the link to a page is left to the browser, and what the link says. */
const pressed = (open: (() => void) | undefined) => {
  const { place } = draw(
    <Tips>
      <LinkContext value={(_address, drawn) => drawn({ icon: <i />, name: "Tides", open })}>
        <TextLink address={PAGE} text={PAGE}>
          {PAGE}
        </TextLink>
      </LinkContext>
    </Tips>,
  );
  const link = place.querySelector("a");
  const press = new MouseEvent("click", { bubbles: true, cancelable: true });
  // Else the page of the tests would leave for it.
  let isLeft = false;
  place.addEventListener("click", (event) => {
    isLeft = !event.defaultPrevented;
    event.preventDefault();
  });
  link?.dispatchEvent(press);
  return { says: link?.textContent, isLeft };
};

it("calls a page by its name, and leaves it to the browser where nothing here shows it", () => {
  let count = 0;
  const open = () => {
    count += 1;
  };
  expect(pressed(undefined)).toEqual({ says: "Tides", isLeft: true });
  expect(count).toBe(0);
  expect(pressed(open)).toEqual({ says: "Tides", isLeft: false });
  expect(count).toBe(1);
});
