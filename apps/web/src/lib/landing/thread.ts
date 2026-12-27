export function setupLandingThread(root: HTMLElement, reducedMotion: boolean): () => void {
  const main = root.querySelector<HTMLElement>("main");
  if (!main) return () => {};

  const calm = reducedMotion;
  main.insertAdjacentHTML("afterbegin", '<svg id="thread" aria-hidden="true"></svg>');
  const thread = main.firstElementChild as SVGSVGElement | null;
  if (!thread) return () => {};

  let reveal!: SVGPathElement;
  let needle!: SVGGElement;
  let end!: SVGGElement;
  let length = 0;
  let points: Array<[number, number]> = [];
  let current = 0;
  let target = 0;
  let frame = 0;

  const show = () => {
    reveal.style.strokeDashoffset = String(length - current);
    const point = reveal.getPointAtLength(current);
    const previous = reveal.getPointAtLength(Math.max(0, current - 5));
    const angle = (Math.atan2(point.y - previous.y, point.x - previous.x) * 180) / Math.PI;
    const done = current >= length - 2;
    needle.setAttribute("transform", `translate(${point.x} ${point.y}) rotate(${angle + 90})`);
    needle.style.opacity = done ? "0" : "1";
    end.style.opacity = done ? "1" : "0";
  };
  const tick = () => {
    current += (target - current) * 0.14;
    if (Math.abs(target - current) < 1) current = target;
    show();
    frame = current === target ? 0 : requestAnimationFrame(tick);
  };
  const pull = () => {
    const want = innerHeight * 0.72 - main.getBoundingClientRect().top;
    const bottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
    target = 0;
    for (const [y, l] of points) {
      if (y > want) break;
      target = l;
    }
    if (calm || bottom) target = length;
    if (calm) {
      current = length;
      show();
    } else if (!frame) {
      frame = requestAnimationFrame(tick);
    }
  };
  const draw = () => {
    const width = main.clientWidth;
    const height = main.offsetHeight;
    const gap = Math.max(9, (width - 1180) / 2 - 8);
    let x = width - gap;
    let y = 30;
    let d = `M${x} ${y}`;
    let eyes = "";
    const eye = (cx: number, cy: number) => {
      eyes += `<circle cx="${cx}" cy="${cy}" r="6" fill="#2b2a28" stroke="#c49a45" stroke-width="3.5"/>`;
    };
    eye(x, y);
    for (const section of [...main.querySelectorAll<HTMLElement>(":scope > section")].slice(1)) {
      const bottom = section.offsetTop;
      const other = x > width / 2 ? gap : width - gap;
      const middle = (y + bottom - 56) / 2;
      d += `C${x + 14} ${middle} ${x - 14} ${middle} ${x} ${bottom - 56}C${x} ${bottom + 10} ${other} ${bottom - 10} ${other} ${bottom + 56}`;
      eye(x, bottom - 56);
      eye(other, bottom + 56);
      x = other;
      y = bottom + 56;
    }
    const bottom = height - 36;
    const center = width / 2;
    d += `C${x + 14} ${(y + bottom) / 2} ${x - 14} ${(y + bottom) / 2} ${x} ${bottom - 46}C${x} ${bottom} ${x} ${bottom} ${center} ${bottom}`;
    const line = (color: string, strokeWidth: number, attrs = "") =>
      `<path d="${d}" fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" ${attrs}/>`;
    thread.innerHTML = `<defs><mask id="sewn" maskUnits="userSpaceOnUse" x="-20" y="0" width="${width + 40}" height="${height}">${line("#fff", 16, 'class="reveal"')}</mask></defs><g mask="url(#sewn)">${line("#0003", 4, 'transform="translate(2 4)"') + line("#b5642a", 3.6) + line("#fff7", 3.6, 'stroke-dasharray="1.5 5"') + eyes}</g><g class="end"><path d="M${center} ${bottom}c-34-26-46 12 0 0c34-26 46 12 0 0M${center} ${bottom}c-10 12-4 24-22 30M${center} ${bottom}c10 12 6 26 24 28" fill="none" stroke="#b5642a" stroke-width="3.2" stroke-linecap="round"/><circle cx="${center}" cy="${bottom}" r="11" fill="#c8953c" stroke="#8a6427" stroke-width="2"/><path d="M${center - 4} ${bottom - 4}l8 8m0-8l-8 8" stroke="#7a3f14" stroke-width="2"/></g><g class="needle"><path d="M-3.5 5L-2 -40Q0 -56 2 -40L3.5 5Q0 11 -3.5 5Z" fill="url(#steel)" stroke="#5d646b"/><ellipse rx="1.4" ry="5" fill="#2b2a28"/></g>`;
    reveal = thread.querySelector<SVGPathElement>(".reveal")!;
    needle = thread.querySelector<SVGGElement>(".needle")!;
    end = thread.querySelector<SVGGElement>(".end")!;
    length = reveal.getTotalLength();
    reveal.style.strokeDasharray = `${length} ${length}`;
    points = [];
    for (let k = 0; k <= 600; k++) {
      const segment = (length * k) / 600;
      points.push([reveal.getPointAtLength(segment).y, segment]);
    }
    current = Math.min(current, length);
    show();
    pull();
  };

  const resizeObserver = new ResizeObserver(draw);
  resizeObserver.observe(main);
  const onScroll = () => pull();
  addEventListener("scroll", onScroll, { passive: true });

  return () => {
    resizeObserver.disconnect();
    removeEventListener("scroll", onScroll);
    if (frame) cancelAnimationFrame(frame);
  };
}
