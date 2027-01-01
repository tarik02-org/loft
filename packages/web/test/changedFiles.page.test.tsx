import { draw } from "./draw.ts";

import type { ChangedFile } from "@loft/client/timeline/row";
import { FileNamesContext } from "@loft/ui/FileName";
import { Tips } from "@loft/ui/Tip";
import type { NamedFile } from "@loft/utils/fileNames";
import { useContext, useState } from "react";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vite-plus/test";

import { ChangedFiles } from "../src/components/timeline/ChangedFiles.tsx";
import { TimelineContext } from "../src/components/timeline/context.ts";
import { followPresses } from "../src/dock/press.ts";

function Card({
  files,
  openChanges,
}: {
  readonly files: ReadonlyArray<ChangedFile>;
  readonly openChanges?: () => void;
}) {
  const actions = useContext(TimelineContext);
  const [names, setNames] = useState<ReadonlyArray<string>>([]);
  const open = {
    has: (id: string) => names.includes(id),
    toggle: (id: string) => {
      setNames(names.includes(id) ? names.filter((name) => name !== id) : [...names, id]);
    },
  };

  return (
    <TimelineContext value={{ ...actions, open, openChanges }}>
      <Tips>
        <ChangedFiles row={{ kind: "changed", id: "1:changed", first: 1, files }} />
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

it("makes the whole file row clickable and opens the file in its environment", () => {
  const opened: Array<NamedFile> = [];
  const { place } = draw(
    <FileNamesContext value={{ has: async () => true, open: (file) => opened.push(file) }}>
      <Card files={[{ path: "src/access/index.ts", at: "studio", added: 1600, removed: 0 }]} />
    </FileNamesContext>,
  );

  expect(place.textContent).toContain("1 file changed");
  expect(place.textContent).toContain("+1.6k");
  expect(place.textContent).not.toContain("-0");
  expect(place.textContent).toContain("src/access");

  const rowButton = place.querySelector<HTMLButtonElement>("li button");
  expect(rowButton).not.toBeNull();
  expect(rowButton?.hasAttribute("data-opens")).toBe(true);

  rowButton?.click();
  expect(opened).toEqual([{ name: "src/access/index.ts", at: "studio" }]);

  rowButton?.querySelector<HTMLElement>('[role="group"]')?.click();
  expect(opened).toHaveLength(2);
});

it("keeps path in missing-file tooltip and opens on first click if the file returns", async () => {
  let exists = false;
  const opened: Array<NamedFile> = [];
  const { place } = draw(
    <FileNamesContext value={{ has: async () => exists, open: (file) => opened.push(file) }}>
      <Card files={[{ path: "src/removed.ts", added: 1, removed: 3 }]} />
    </FileNamesContext>,
  );

  const rowButton = place.querySelector<HTMLButtonElement>("li button");
  expect(rowButton).not.toBeNull();

  rowButton?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));

  await vi.waitFor(() => {
    expect(rowButton?.getAttribute("aria-disabled")).toBe("true");
  });
  expect(rowButton?.hasAttribute("data-opens")).toBe(false);
  expect(rowButton?.getAttribute("data-tip")).toBe("src/removed.ts\nThis file no longer exists");

  rowButton?.click();
  await Promise.resolve();
  expect(opened).toEqual([]);

  exists = true;
  rowButton?.click();

  await vi.waitFor(() => {
    expect(opened).toEqual([{ name: "src/removed.ts" }]);
  });
  expect(rowButton?.getAttribute("aria-disabled")).toBeNull();
  expect(rowButton?.hasAttribute("data-opens")).toBe(true);
});

it("routes middle-click only for existing file rows via followPresses", async () => {
  let exists = true;
  const opened: Array<NamedFile> = [];
  const stop = followPresses();

  try {
    const { place } = draw(
      <FileNamesContext value={{ has: async () => exists, open: (file) => opened.push(file) }}>
        <Card files={[{ path: "src/app.ts", added: 2, removed: 1 }]} />
      </FileNamesContext>,
    );

    const rowButton = place.querySelector<HTMLButtonElement>("li button");
    expect(rowButton).not.toBeNull();

    rowButton?.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }));
    expect(opened).toEqual([{ name: "src/app.ts" }]);

    exists = false;
    rowButton?.focus();
    await vi.waitFor(() => {
      expect(rowButton?.getAttribute("aria-disabled")).toBe("true");
    });

    rowButton?.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }));
    expect(opened).toHaveLength(1);
  } finally {
    stop();
  }
});

it("opens the diff view from the header button without changing collapse state", () => {
  let diffOpened = 0;
  const { place } = draw(
    <Card
      files={[{ path: "src/app.ts", added: 10, removed: 2 }]}
      openChanges={() => {
        diffOpened += 1;
      }}
    />,
  );

  const toggle = place.querySelector<HTMLButtonElement>("button[aria-expanded]");
  const diff = place.querySelector<HTMLButtonElement>('button[aria-label="Open diff"]');
  expect(toggle?.getAttribute("aria-expanded")).toBe("true");
  expect(diff).not.toBeNull();
  expect(diff?.hasAttribute("data-opens")).toBe(true);

  flushSync(() => {
    diff?.click();
  });

  expect(diffOpened).toBe(1);
  expect(toggle?.getAttribute("aria-expanded")).toBe("true");
  expect(place.querySelectorAll("li")).toHaveLength(1);

  flushSync(() => {
    toggle?.click();
  });
  expect(toggle?.getAttribute("aria-expanded")).toBe("false");

  flushSync(() => {
    diff?.click();
  });

  expect(diffOpened).toBe(2);
  expect(toggle?.getAttribute("aria-expanded")).toBe("false");
  expect(place.querySelector("li")).toBeNull();
});

it("omits the header diff button when no diff opener is available", () => {
  const { place } = draw(<Card files={[{ path: "src/app.ts", added: 1, removed: 0 }]} />);
  expect(place.querySelector('button[aria-label="Open diff"]')).toBeNull();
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
