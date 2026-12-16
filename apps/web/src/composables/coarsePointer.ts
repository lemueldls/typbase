/** Touch-first device: no hover and coarse pointer. */
export function useCoarsePointer() {
  return useMediaQuery("(hover: none) and (pointer: coarse)");
}
