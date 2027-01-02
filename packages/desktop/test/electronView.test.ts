import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { beforeEach, vi } from "vite-plus/test";

import { Server } from "../src/address.ts";
import { Apps } from "../src/Apps.ts";
import { ElectronWindow } from "../src/electron/ElectronWindow.ts";
import { ElectronWindowLive } from "../src/electron/ElectronWindowLive.ts";
import type { Area } from "../src/Kept.ts";
import { KeptStore } from "../src/KeptStore.ts";
import { OwnPage } from "../src/OwnPage.ts";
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

type HearInput = (event: Event, input: { readonly type: string }) => void;

class Contents extends Events {
  readonly id = ++made;
  address = "";
  isGone = false;
  hasEdits = false;
  isWaiting = false;
  pasted = 0;
  readonly #hearInput: Array<HearInput> = [];

  override on(name: string, listener: EventListener) {
    if (name === "before-mouse-event") {
      this.#hearInput.push(listener);
      return;
    }
    super.on(name, listener);
  }

  press(type: string) {
    for (const hear of this.#hearInput) {
      hear(new Event("before-mouse-event"), { type });
    }
  }

  paste() {
    this.pasted += 1;
  }

  setWindowOpenHandler() {}

  loadURL(address: string) {
    this.address = address;
    return Promise.resolve();
  }

  isDestroyed() {
    return this.isGone;
  }

  getURL() {
    return this.address;
  }

  close(options?: { waitForBeforeUnload: boolean }) {
    if (options?.waitForBeforeUnload && this.hasEdits) {
      this.isWaiting = true;
      return;
    }
    this.isGone = true;
    this.dispatchEvent(new Event("destroyed"));
  }

  beforeUnload() {
    this.isWaiting = false;
    if (!this.dispatchEvent(new Event("will-prevent-unload", { cancelable: true }))) {
      this.close();
    }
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

class App extends Events {
  hasQuit = false;
  isQuitting = false;
  answer: "Stay" | "Leave" = "Stay";

  quit() {
    if (this.isQuitting) {
      return;
    }
    this.isQuitting = true;
    this.dispatchEvent(new Event("before-quit"));
    // Electron requests every window's close before any renderer answers beforeunload.
    for (const window of windows) {
      if (!window.isDestroyed()) {
        window.close();
      }
    }
    this.hasQuit = windows.every((window) => window.isDestroyed());
    this.isQuitting = this.hasQuit;
  }
}

let app = new App();

beforeEach(() => {
  windows.length = 0;
  app = new App();
});

class Host extends Events {
  readonly children = new Set<Child>();
  isClosed = false;
  isHidden = false;
  animated = false;
  readonly contentView = Object.assign(new Events(), {
    children: [] as Array<Child>,
    getBounds: () => this.bounds,
    addChildView: (child: Child) => {
      this.children.add(child);
      this.contentView.children = [...this.children];
    },
    removeChildView: (child: Child) => {
      this.children.delete(child);
      this.contentView.children = [...this.children];
    },
  });
  bounds: Area;

  constructor(options: Pick<Area, "width" | "height">) {
    super();
    this.bounds = { x: 0, y: 0, ...options };
    windows.push(this);
  }

  static getFocusedWindow() {
    return null;
  }

  isFocused() {
    return false;
  }

  close() {
    if (!this.dispatchEvent(new Event("close", { cancelable: true }))) {
      return false;
    }
    this.isClosed = true;
    this.dispatchEvent(new Event("closed"));
    return true;
  }

  hide() {
    this.isHidden = true;
  }

  isDestroyed() {
    return this.isClosed;
  }

  isMaximized() {
    return false;
  }

  getNormalBounds() {
    return this.bounds;
  }

  getBounds() {
    return this.bounds;
  }

  setMinimumSize() {}

  setBounds(bounds: Partial<Area>, animate = false) {
    this.animated = animate;
    this.bounds = { ...this.bounds, ...bounds };
    this.contentView.dispatchEvent(new Event("bounds-changed"));
  }
}

vi.mock("electron", () => ({
  get BaseWindow() {
    return Host;
  },
  get BrowserWindow() {
    return App;
  },
  get WebContentsView() {
    return Child;
  },
  get app() {
    return app;
  },
  get nativeTheme() {
    return new Events();
  },
  dialog: { showMessageBoxSync: () => (app.answer === "Stay" ? 1 : 0) },
  systemPreferences: {
    isSwipeTrackingFromScrollEventsEnabled: () => true,
    getAnimationSettings: () => ({ prefersReducedMotion: false }),
  },
  screen: {
    getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }],
    getDisplayMatching: () => ({ workArea: { x: -1920, y: 20, width: 1920, height: 1060 } }),
  },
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

      const page = yield* OwnPage;
      const pick = Effect.fnUntraced(function* (server: Server) {
        const window = yield* page.last;
        if (window === undefined) {
          throw new Error("Missing picker");
        }
        yield* apps.change(server, window);
      });
      const goBack = (server: Server) => {
        const contents = windows[0]?.children.values().next().value?.webContents.id ?? 0;
        return apps.hear({ _tag: "OtherServer" }, { contents, origin: server, address: server, isWholePage: true });
      };
      yield* apps.openLast;
      check(OWN, `${PAGES_ORIGIN}/`, picker);
      const launcher = windows[0]?.children.values().next().value;

      yield* pick(HOME);
      expect(launcher?.webContents.isGone).toBe(true);
      check(partitionOf(HOME), `${HOME}/`, { width: 1280, height: 820 });
      windows[0]?.setBounds(resized);
      check(partitionOf(HOME), `${HOME}/`, resized);
      expect(launcher?.bounds).toMatchObject(picker);

      yield* goBack(HOME);
      check(OWN, `${PAGES_ORIGIN}/`, picker);
      expect(windows[0]?.bounds).toMatchObject({ x: -1260, y: 260 });
      expect(windows[0]?.animated).toBe(process.platform === "darwin");
      expect((yield* kept.now).place).toMatchObject(resized);
      windows[0]?.setBounds({ width: 665, height: 620 });

      yield* pick(WORK);
      check(partitionOf(WORK), `${WORK}/`, resized);
      yield* goBack(WORK);
      check(OWN, `${PAGES_ORIGIN}/`, picker);
      expect((yield* kept.now).place).toMatchObject(resized);

      yield* pick(HOME);
      yield* page.open();
      yield* apps.close(HOME);
      expect(windows.map((host) => host.isClosed)).toEqual([true, false]);
    }).pipe(Effect.provide(electron.layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("pastes for a page once for each time that the person has pressed something", () =>
  Effect.gen(function* () {
    const service = yield* ElectronWindow;
    const options = { partition: OWN, width: 900, height: 700, isFrameless: true, mayGo: () => true };
    const window = yield* service.open({ ...options, hear: () => Effect.void });
    const contents = windows[0]?.children.values().next().value?.webContents;

    yield* window.act("paste");
    expect(contents?.pasted).toBe(0);
    contents?.press("mouseDown");
    yield* window.act("paste");
    yield* window.act("paste");
    expect(contents?.pasted).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(ElectronWindowLive.pipe(Layer.provide(NodeServices.layer)))),
);

it.live("resumes Quit after beforeunload, but not after Stay or an ordinary close", () =>
  Effect.gen(function* () {
    const service = yield* ElectronWindow;
    yield* service.open({
      partition: OWN,
      width: 900,
      height: 700,
      isFrameless: true,
      mayGo: () => true,
      hear: () => Effect.void,
      isOnlyHidden: () => true,
      beforeLeaving: () => ({ message: "Leave?", detail: "Unsaved", leave: "Leave", stay: "Stay" }),
    });
    const [host] = windows;
    const contents = host?.children.values().next().value?.webContents;
    if (host === undefined || contents === undefined) {
      throw new Error("Missing app window");
    }

    contents.hasEdits = true;
    app.quit();
    expect(contents.isWaiting).toBe(true);
    contents.beforeUnload();
    expect(app.hasQuit).toBe(false);
    expect(host.isClosed).toBe(false);
    expect(host.isHidden).toBe(false);

    host.close();
    expect(host.isHidden).toBe(true);
    expect(app.hasQuit).toBe(false);

    app.answer = "Leave";
    app.quit();
    expect(app.hasQuit).toBe(false);
    expect(contents.isWaiting).toBe(true);
    contents.beforeUnload();
    expect(app.hasQuit).toBe(true);
    expect(host.isClosed).toBe(true);
    expect(contents.isGone).toBe(true);
  }).pipe(Effect.provide(ElectronWindowLive.pipe(Layer.provide(NodeServices.layer)))),
);

it.live("asks one edited window at a time on Quit and leaves the second usable on Stay", () =>
  Effect.gen(function* () {
    const service = yield* ElectronWindow;
    for (const server of [HOME, WORK]) {
      yield* service.open({
        partition: partitionOf(server),
        width: 900,
        height: 700,
        isFrameless: true,
        mayGo: () => true,
        hear: () => Effect.void,
        beforeLeaving: () => ({ message: "Leave?", detail: "Unsaved", leave: "Leave", stay: "Stay" }),
      });
    }
    const [east, west] = windows.map((host) => host.children.values().next().value?.webContents);
    if (east === undefined || west === undefined) {
      throw new Error("Missing app window");
    }
    east.hasEdits = true;
    west.hasEdits = true;
    app.quit();
    expect([east.isWaiting, west.isWaiting]).toEqual([true, false]);
    app.answer = "Leave";
    east.beforeUnload();
    expect(west.isWaiting).toBe(true);
    app.answer = "Stay";
    west.beforeUnload();
    expect([east.isGone, west.isGone, app.hasQuit]).toEqual([true, false, false]);
  }).pipe(Effect.provide(ElectronWindowLive.pipe(Layer.provide(NodeServices.layer)))),
);
