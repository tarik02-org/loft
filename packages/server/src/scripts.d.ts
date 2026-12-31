/** Scripts are files of their own, and their text for whoever imports one: `@loft/plugin-build/textOfScripts`. */
declare module "*.sh" {
  const text: string;
  export default text;
}
declare module "*.ps1" {
  const text: string;
  export default text;
}
declare module "*.browser.js" {
  const text: string;
  export default text;
}
