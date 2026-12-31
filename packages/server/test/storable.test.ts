import { storable, storableJson } from "@loft/database/storable";
import { expect, it } from "vite-plus/test";

it("puts signs in the place of what the database does not take, in values and in names", () => {
  expect(storable("a\0b\ud800")).toBe("a\u2400b\ufffd");
  const given = { "na\0me": ["va\0lue", { "\ud800": 1 }], plain: null };
  expect(JSON.parse(storableJson(JSON.stringify(given)))).toEqual({
    "na\u2400me": ["va\u2400lue", { "\ufffd": 1 }],
    plain: null,
  });
});
