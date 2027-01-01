import { draw } from "./draw.ts";

import type { ChangedFile } from "@loft/client/timeline/row";
import { FileNamesContext } from "@loft/ui/FileName";
import { Tips } from "@loft/ui/Tip";
import type { NamedFile } from "@loft/utils/fileNames";
import { useContext, useState } from "react";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";

import { ChangedFiles } from "../src/components/timeline/ChangedFiles.tsx";
import { TimelineContext } from "../src/components/timeline/context.ts";

function Card({ files }: { readonly files: ReadonlyArray<ChangedFile> }) {
  const actions = useContext(TimelineContext);
  const [names, setNames] = useState<ReadonlyArray<string>>([]);
  const open = {
    has: (id: string) => names.includes(id),
    toggle: (id: string) => {
      setNames(names.includes(id) ? names.filter((name) => name !== id) : [...names, id]);
    },
  };

  return (
    <TimelineContext value={{ ...actions, open }}>
      <Tips>
        <ChangedFiles row={{ kind: "changed", id: "1:changed", files }} />
      </Tips>
    </TimelineContext>
  );
}

it("counts even the hidden files and keeps the full list when the card reopens", () => {
  const files = [
    { path: "added.ts", added: 22, removed: 0 },
    ...Array.from({ length: 5 }, (_, i) => ({ path: `empty${i}.ts`, added: 0, removed: 0 })),
    { path: "last.ts", added: 0, removed: 6 },
  ];
  const { place } = draw(<Card files={files} />);
  const header = place.querySelector("button");

  expect(header?.textContent).toContain("7 files changed");
  expect(header?.textContent).toContain("+22");
  expect(header?.textContent).toContain("-6");
  expect(place.textContent).not.toMatch(/[+-]0/);
  expect(place.querySelectorAll("li")).toHaveLength(6);
  expect(place.textContent).not.toContain("last.ts");

  const more = place.querySelectorAll("button")[1];
  expect(more?.textContent).toBe("Show all 7 files");
  flushSync(() => {
    more?.click();
  });
  expect(place.textContent).toContain("last.ts");
  expect(place.textContent).not.toMatch(/[+-]0/);

  flushSync(() => {
    header?.click();
  });
  expect(header?.getAttribute("aria-expanded")).toBe("false");
  expect(place.querySelector("li")).toBeNull();
  flushSync(() => {
    header?.click();
  });
  expect(place.textContent).toContain("last.ts");
  flushSync(() => {
    place.querySelectorAll("button")[1]?.click();
  });
  expect(place.textContent).not.toContain("last.ts");
});

it("shows the folder beside the name and opens the file in its environment", () => {
  const opened: Array<NamedFile> = [];
  const { place } = draw(
    <FileNamesContext value={{ has: async () => true, open: (file) => opened.push(file) }}>
      <Card files={[{ path: "src/access/index.ts", at: "studio", added: 4, removed: 0 }]} />
    </FileNamesContext>,
  );
  expect(place.textContent).toContain("1 file changed");
  expect(place.textContent).not.toContain("-0");
  expect(place.textContent).toContain("src/access");
  place.querySelector<HTMLElement>('[role="link"]')?.click();
  expect(opened).toEqual([{ name: "src/access/index.ts", at: "studio" }]);
});

it("folds a shared folder without hiding its neighbors or repeating the path", () => {
  const files = ["packages/web/src/main.ts", "packages/server/src/main.ts", "packages/web/src/styles/base.css"].map(
    (path) => ({ path, added: 1, removed: 0 }),
  );
  const { place } = draw(<Card files={files} />);
  const web = [...place.querySelectorAll("button")].find((button) => button.textContent.includes("web/src"));

  expect(web?.getAttribute("aria-expanded")).toBe("true");
  expect(place.textContent.match(/packages/g)).toHaveLength(1);
  expect(place.textContent).toContain("styles/");
  expect(place.textContent.match(/main.ts/g)).toHaveLength(2);

  flushSync(() => {
    web?.click();
  });
  expect(place.textContent).not.toContain("base.css");
  expect(place.textContent).toContain("server/src/");
  expect(place.textContent.match(/main.ts/g)).toHaveLength(1);
});

it("keeps nested folders folded until Show all reveals every file", () => {
  const files = ["README.md", "src/app.ts", ...Array.from({ length: 6 }, (_, index) => `src/test/file${index}.ts`)].map(
    (path) => ({
      path,
      added: 1,
      removed: 0,
    }),
  );
  const { place } = draw(<Card files={files} />);
  const press = (label: string) => {
    flushSync(() => {
      [...place.querySelectorAll("button")].find((button) => button.textContent.includes(label))?.click();
    });
  };

  expect(place.textContent).toContain("file3.ts");
  expect(place.textContent).not.toContain("file4.ts");
  press("test");
  press("src");
  press("src");
  expect(place.textContent).toContain("app.ts");
  expect(place.textContent).not.toContain("file3.ts");

  press("Show all 8 files");
  expect(place.textContent).toContain("file5.ts");
});
