import { NOTHING_KNOWN } from "@loft/domain/Model";
import type { Effort } from "@loft/domain/Model";
import { ProviderName } from "@loft/domain/Provider";
import { expect, it } from "vite-plus/test";

import { listModels } from "./modelList.ts";

const begins = (id: string, efforts: ReadonlyArray<Effort> | null) =>
  listModels([
    {
      provider: ProviderName.make("test"),
      models: [
        {
          ...NOTHING_KNOWN,
          id,
          name: id,
          made: `anthropic/${id}`,
          efforts,
        },
      ],
    },
  ])[0]?.defaultEffort;

it("begins with the effort that is usual, or with the next below it that a model knows", () => {
  expect(begins("claude-one", ["off", "low", "medium", "high", "max"])).toBe("high");
  expect(begins("claude-two", ["off", "low", "medium"])).toBe("medium");
  // It can do no less.
  expect(begins("claude-three", ["max"])).toBe("max");
  expect(begins("claude-four", null)).toBe("off");
});
