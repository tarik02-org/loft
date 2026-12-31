import type { Given } from "./given.ts";

/** Parameters of addresses from more than a text, and those of a `URL`, which change it. */
export function installAddresses({ asText, install }: Given) {
  const NativeParams = globalThis.URLSearchParams;
  /** The extension's own takes nothing but a text, and is silently empty with anything else. */
  class URLSearchParams extends NativeParams {
    constructor(init: unknown = "") {
      const isText = typeof init !== "object" || init === null;
      super(isText ? asText(init) : "");
      if (!isText) {
        // SAFETY: what is no list of pairs fails in the loop, as it does on the platform.
        const pairs = Symbol.iterator in init ? Array.from(init as Iterable<[unknown, unknown]>) : Object.entries(init);
        for (const [name, value] of pairs) {
          super.append(asText(name), asText(value));
        }
      }
    }
  }

  const { URL } = globalThis;
  /** The parameters of an address change it. */
  class ParamsOfUrl extends URLSearchParams {
    readonly #url: InstanceType<typeof URL>;
    constructor(url: InstanceType<typeof URL>) {
      super(url.search);
      this.#url = url;
    }
    #write() {
      this.#url.search = this.toString();
    }
    override append(name: string, value: string) {
      super.append(name, value);
      this.#write();
    }
    override delete(name: string) {
      super.delete(name);
      this.#write();
    }
    override set(name: string, value: string) {
      super.set(name, value);
      this.#write();
    }
    override sort() {
      super.sort();
      this.#write();
    }
  }
  const paramsOf = new WeakMap<InstanceType<typeof URL>, ParamsOfUrl>();
  Object.defineProperty(URL.prototype, "searchParams", {
    configurable: true,
    get(this: InstanceType<typeof URL>) {
      const known = paramsOf.get(this);
      // Another search may have been set since.
      if (known !== undefined && known.toString() === new URLSearchParams(this.search).toString()) {
        return known;
      }
      const made = new ParamsOfUrl(this);
      paramsOf.set(this, made);
      return made;
    },
  });

  install({ URLSearchParams });
}
