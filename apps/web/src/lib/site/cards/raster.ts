import { MAX_CARD_PNG_BYTES } from "./typst";

const RASTER_TIMEOUT_MS = 5000;

/** Draws a self-contained SVG card into a fixed-size PNG. */
export async function rasterizeCardSvg(
  svg: string,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = await loadImage(url);
    const aspect = image.naturalWidth / image.naturalHeight;
    if (!Number.isFinite(aspect) || Math.abs(aspect - width / height) > 0.01) {
      throw new Error(`Card SVG must have a ${width}:${height} aspect ratio.`);
    }

    const canvas =
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(width, height)
        : Object.assign(document.createElement("canvas"), { width, height });
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create a canvas for the card image.");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, width, height);

    const blob =
      "convertToBlob" in canvas
        ? await canvas.convertToBlob({ type: "image/png" })
        : await canvasToBlob(canvas);
    if (blob.size > MAX_CARD_PNG_BYTES) throw new Error("Card PNG output is too large.");

    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.decoding = "async";
  const loaded = new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Could not rasterize the card SVG."));
  });
  image.src = url;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      loaded,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Card rasterization timed out.")),
          RASTER_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }

  return image;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode the card PNG."));
    }, "image/png");
  });
}
