declare module "@wterm/dom/css";

declare module "*.css?inline" {
  const text: string;
  export default text;
}

/** Made by `build/sources.ts`: the halves of Loft's own plugins where the page is not built. */
declare module "virtual:plugin-sources" {
  export const sources: Readonly<Record<string, (() => Promise<unknown>) | undefined>>;
}
