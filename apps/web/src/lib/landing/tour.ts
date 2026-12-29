export function setupLandingTour(root: HTMLElement, reducedMotion: boolean): () => void {
  const tour = root.querySelector<HTMLVideoElement>("#tourv");
  const chapters = [...root.querySelectorAll<HTMLButtonElement>(".chap button")];
  if (!tour || chapters.length === 0) return () => {};

  let current = -1;
  const select = (index: number) => {
    current = index;
    chapters.forEach((button, buttonIndex) => {
      button.setAttribute("aria-pressed", String(buttonIndex === index));
      button.style.setProperty("--p", "0");
    });
  };
  const go = (index: number, play: boolean) => {
    select(index);
    tour.currentTime = Number(chapters[index]?.dataset.a ?? 0);
    if (play) void tour.play().catch(() => {});
  };
  const syncChapter = () => {
    let index = 0;
    for (let buttonIndex = 1; buttonIndex < chapters.length; buttonIndex += 1) {
      if (Number(chapters[buttonIndex]?.dataset.a ?? 0) > tour.currentTime) break;
      index = buttonIndex;
    }
    if (index !== current) select(index);

    const button = chapters[current];
    if (!button) return;
    const start = Number(button.dataset.a ?? 0);
    const end = Number(button.dataset.b ?? 0);
    const progress =
      end === start ? 0 : Math.max(0, Math.min(1, (tour.currentTime - start) / (end - start)));
    button.style.setProperty("--p", String(progress));
  };
  const onLoadedMetadata = syncChapter;
  const onEnded = () => {
    if (!tour.paused) go(0, true);
  };
  const chapterHandlers = chapters.map((button, index) => {
    const handler = () => go(index, true);
    button.addEventListener("click", handler);
    return [button, handler] as const;
  });
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (!entry) return;
      if (entry.isIntersecting && !reducedMotion) void tour.play().catch(() => {});
      else tour.pause();
    },
    { threshold: 0.35 },
  );
  tour.addEventListener("loadedmetadata", onLoadedMetadata);
  tour.addEventListener("timeupdate", syncChapter);
  tour.addEventListener("ended", onEnded);
  observer.observe(tour);
  if (tour.readyState) syncChapter();

  return () => {
    tour.pause();
    for (const [button, handler] of chapterHandlers) button.removeEventListener("click", handler);
    tour.removeEventListener("loadedmetadata", onLoadedMetadata);
    tour.removeEventListener("timeupdate", syncChapter);
    tour.removeEventListener("ended", onEnded);
    observer.disconnect();
  };
}
