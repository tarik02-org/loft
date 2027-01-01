import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";

import { Server } from "../src/address.ts";
import { Apps } from "../src/Apps.ts";
import { ElectronWindowLive } from "../src/electron/ElectronWindowLive.ts";
import type { Area } from "../src/Kept.ts";
import { KeptStore } from "../src/KeptStore.ts";
import { OWN, PAGES_ORIGIN } from "../src/pages.ts";
import { partitionOf } from "../src/partition.ts";
import { makeElectron } from "./standIns.ts";

const HOME = Server.make("https://home.example.com");
const WORK = Server.make("https://work.example.com");

class Events extends EventTarget {
  on(name: string, listener: EventListener) {
    this.addEventListener(name, listener);
  }
  off(name: string, listener: EventListener) {
    this.removeEventListener(name, listener);
  }
  once(name: string, listener: EventListener) {
    this.addEventListener(name, listener, { once: true });
  }
}

let made = 0;

class Contents extends Events {
  readonly id = ++made;
  address = "";
  isGone = false;

  setWindowOpenHandler() {}

  loadURL(address: string) {
    this.address = address;
    return Promise.resolve();
  }

  isDestroyed() {
    return this.isGone;
  }

  close() {
    this.isGone = true;
    this.dispatchEvent(new Event("destroyed"));
  }
}

class Child {
  readonly webContents = new Contents();
  bounds?: Area;
  readonly partition: string;

  constructor({ webPreferences }: { webPreferences: { partition: string } }) {
    this.partition = webPreferences.partition;
  }

  setBackgroundColor() {}

  setBounds(bounds: Area) {
    this.bounds = bounds;
  }
}

const windows: Array<Host> = [];
class Host extends Events {
  readonly children = new Set<Child>();
  readonly contentView = {
    addChildView: (child: Child) => this.children.add(child),
    removeChildView: (child: Child) => this.children.delete(child),
  };
  bounds: Area;

  constructor(options: Pick<Area, "width" | "height">) {
    super();
    this.bounds = { x: 0, y: 0, ...options };
    windows.push(this);
  }

  isDestroyed() {
    return false;
  }

  isMaximized() {
    return false;
  }

  getNormalBounds() {
    return this.bounds;
  }

  getContentBounds() {
    return this.bounds;
  }

  setMinimumSize() {}
  center() {}

  setBounds(bounds: Partial<Area>) {
    this.bounds = { ...this.bounds, ...bounds };
    this.dispatchEvent(new Event("resize"));
  }
}

vi.mock("electron", () => ({
  get BaseWindow() {
    return Host;
  },
  get WebContentsView() {
    return Child;
  },
  get app() {
    return new Events();
  },
  get nativeTheme() {
    return new Events();
  },
  systemPreferences: { isSwipeTrackingFromScrollEventsEnabled: () => true },
  screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }] },
}));

it.live("reuses the native host and fits only the current child from launcher to app to another server", () =>
  Effect.gen(function* () {
    const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const electron = makeElectron({ folder, windowsLayer: ElectronWindowLive.pipe(Layer.provide(NodeServices.layer)) });
    yield* Effect.gen(function* () {
      const apps = yield* Apps;
      const kept = yield* KeptStore;
      const picker = { width: 600, height: 580 };
      const resized = { x: 40, y: 70, width: 1150, height: 755 };
      const check = (partition: string, address: string, size: { width: number; height: number }) => {
        expect(windows).toHaveLength(1);
        const [host] = windows;
        expect(host?.bounds).toMatchObject(size);
        expect([...(host?.children ?? [])]).toMatchObject([
          {
            partition,
            webContents: { address, isGone: false },
            bounds: { x: 0, y: 0, width: size.width, height: size.height },
          },
        ]);
      };

      yield* apps.openLast;
      check(OWN, `${PAGES_ORIGIN}/`, picker);
      const launcher = windows[0]?.children.values().next().value;

      yield* apps.change(HOME);
      expect(launcher?.webContents.isGone).toBe(true);
      check(partitionOf(HOME), `${HOME}/`, { width: 1280, height: 820 });
      windows[0]?.setBounds(resized);
      check(partitionOf(HOME), `${HOME}/`, resized);
      expect(launcher?.bounds).toMatchObject(picker);

      yield* apps.openOtherServer;
      check(OWN, `${PAGES_ORIGIN}/`, picker);
      expect((yield* kept.now).place).toMatchObject(resized);
      windows[0]?.setBounds({ width: 665, height: 620 });

      yield* apps.change(WORK);
      check(partitionOf(WORK), `${WORK}/`, resized);
      yield* apps.openOtherServer;
      check(OWN, `${PAGES_ORIGIN}/`, picker);
      expect((yield* kept.now).place).toMatchObject(resized);
    }).pipe(Effect.provide(electron.layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
