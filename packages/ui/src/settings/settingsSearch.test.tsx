import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { Things } from "#/settings/Things.tsx";
import { fromOrReset, SettingsRow, SettingsSection } from "#/settings/settingsLayout.tsx";
import { ChangedContext, SearchedContext } from "#/settings/settingsSearch.tsx";

const changed = (words: ReadonlyArray<string>, children: ReactNode) =>
  renderToStaticMarkup(
    <ChangedContext value>
      <SearchedContext value={{ words, around: "", isWhole: false }}>{children}</SearchedContext>
    </ChangedContext>,
  );

it("counts the settings this place says, not a matching heading or an inherited value", () => {
  const threads = (
    <SettingsSection id="threads" title="Threads">
      <SettingsRow id="quiet" title="Muted" {...fromOrReset(false, undefined, () => undefined)} />
      <SettingsRow id="settle" title="Settle" from="Everywhere" />
    </SettingsSection>
  );

  for (const words of [[], ["threads"], ["threads", "muted"]]) {
    const html = changed(words, threads);
    expect(html).toContain('data-setting="quiet" data-found=""');
    expect(html).not.toContain("Settle");
    expect(html.match(/data-found=""/g)).toHaveLength(1);
  }
  expect(changed(["settle"], threads)).not.toContain('data-found=""');
});

it("filters out inherited rules before taking the first rows of a long list", () => {
  const rules = (
    <Things<string>
      id="rules"
      title="Restrictions"
      things={[...Array.from({ length: 20 }, (_, i) => `Inherited ${i}`), "Own rule"]}
      isChanged={(thing) => thing === "Own rule"}
      nameOf={(thing) => thing}
      keyOf={(thing) => thing}
      detail={() => ""}
      empty={null}
    />
  );

  const html = changed(["restrictions"], rules);
  expect(html).toContain('data-setting="Own rule" data-found=""');
  expect(html).not.toContain("Inherited");
  expect(html.match(/ data-found="/g)).toHaveLength(1);
});
