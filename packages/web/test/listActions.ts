/** No layout in the test page: does the column stretch to the bottom all the way from the scroller to the actions? */
export function actionsAtBottom(): boolean {
  const bar = document.querySelector("main [role=toolbar]")?.closest(".sticky");
  const page = bar?.closest('[data-keeps-scroll="page"]')?.firstElementChild;
  if (!page?.matches(".flex.flex-col.min-h-full") || !bar?.matches("[data-list-actions].mt-auto.bottom-0")) {
    return false;
  }
  for (let box = bar.parentElement; box !== null && box !== page; box = box.parentElement) {
    if (box.classList.contains("contents")) {
      continue;
    }
    const grows = box.matches(".flex-1, .grow") || box.classList.contains("has-[[data-list-actions]]:grow");
    if (!box.matches(".flex.flex-col") || !grows) {
      return false;
    }
  }
  return page.classList.contains("has-[[data-list-actions]]:pb-0");
}
