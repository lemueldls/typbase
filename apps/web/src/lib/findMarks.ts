/**
 * True when a nested segment also overlaps the range, so it owns the mark.
 * Without this, marking a math root paints the whole equation even when the
 * match is one operator such as `int`.
 */
export function hasNestedFindSegment(element: HTMLElement, from: number, to: number): boolean {
  for (const child of element.querySelectorAll<HTMLElement>("[data-tb-from]")) {
    const childFrom = Number(child.dataset.tbFrom);
    const childTo = Number(child.dataset.tbTo);
    if (!Number.isFinite(childFrom) || !Number.isFinite(childTo)) continue;
    if (childTo > from && childFrom < to) return true;
  }

  return false;
}
