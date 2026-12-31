import { draw } from "./draw.ts";

import { PluginId } from "@loft/domain/Plugin";
import { Looks } from "@loft/plugin/web/Looks";
import { Boundary } from "@loft/ui/Boundary";
import { expect, it } from "vite-plus/test";

import { LookedAmong } from "../src/components/handover/looks.tsx";
import { contributedTo } from "@loft/plugin/host/contributed";

const Breaks = () => {
  throw new Error("no luck");
};
const BreaksWithNothing = () => {
  throw undefined;
};

it("puts something else in the place of what broke, also where nothing was thrown, and leaves all beside it", () => {
  const { place } = draw(
    <>
      <b>beside, </b>
      <Boundary instead={({ error }) => `broke: ${String(error)}`}>
        <BreaksWithNothing />
      </Boundary>
    </>,
  );
  expect(place.textContent).toBe("beside, broke: undefined");
});

it("is plain again where a look of a way to hand over breaks", () => {
  const contributed = [contributedTo(Looks, PluginId.make("tiny"), { of: "handover", id: "words" })];
  const { place } = draw(
    <>
      <b>beside, </b>
      <LookedAmong contributed={contributed} way="tiny/words" plain="plain">
        {() => <Breaks />}
      </LookedAmong>
    </>,
  );
  expect(place.textContent).toBe("beside, plain");
});
