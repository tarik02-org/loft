/** Has the person choose files, and gives them on. Nothing happens if they leave it. */
export function chooseFiles(then: (files: ReadonlyArray<File>) => void): void {
  const input = Object.assign(document.createElement("input"), { type: "file", multiple: true, hidden: true });
  input.addEventListener("change", () => {
    input.remove();
    then([...(input.files ?? [])]);
  });
  input.addEventListener("cancel", () => {
    input.remove();
  });
  // Safari may let go of one that is nowhere, before it has told of the files.
  document.body.append(input);
  input.click();
}
