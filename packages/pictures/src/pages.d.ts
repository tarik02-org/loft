/** As its text: Node does that with `--experimental-import-text`. */
declare module "*.html" {
  const text: string;
  export default text;
}
