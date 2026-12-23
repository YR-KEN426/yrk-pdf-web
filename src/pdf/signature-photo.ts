/** Takes the paper out of a photo of a signature. The same steps as in YRK PDF for Windows. */

/** The highest or lowest value within `radius`, in the same time for every radius (van Herk and Gil-Werman). */
function extreme(source: Float32Array, width: number, height: number, radius: number, pick: (a: number, b: number) => number): Float32Array {
  const window = 2 * radius + 1;
  const size = Math.max(width, height) + 2 * radius;
  const [line, prefix, suffix] = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
  const filter = (from: Float32Array, to: Float32Array, start: number, step: number, count: number): void => {
    const length = count + 2 * radius;
    for (let index = 0; index < length; index++) line[index] = from[start + Math.max(0, Math.min(count - 1, index - radius)) * step]!;
    for (let index = 0; index < length; index++) prefix[index] = index % window ? pick(prefix[index - 1]!, line[index]!) : line[index]!;
    for (let index = length - 1; index >= 0; index--) {
      suffix[index] = index === length - 1 || (index + 1) % window === 0 ? line[index]! : pick(suffix[index + 1]!, line[index]!);
    }
    for (let index = 0; index < count; index++) to[start + index * step] = pick(suffix[index]!, prefix[index + window - 1]!);
  };
  const across = new Float32Array(source.length);
  const result = new Float32Array(source.length);
  for (let y = 0; y < height; y++) filter(source, across, y * width, 1, width);
  for (let x = 0; x < width; x++) filter(across, result, x, width, height);
  return result;
}

/** What counts as ink, out of 255. */
const visible = 10;

/** Dust and noise go. Small marks close to the writing stay, because they can be vowels and dots. */
function removeSpecks(pixels: Uint8ClampedArray, width: number, height: number): void {
  const labels = new Int32Array(width * height);
  const queue = new Int32Array(labels.length);
  const sizes: number[] = [];
  const least = Math.max(2, Math.ceil(labels.length * 0.00003));
  for (let start = 0; start < labels.length; start++) {
    if (labels[start] || pixels[start * 4 + 3]! <= visible) continue;
    const label = sizes.length + 1;
    let [head, tail] = [0, 1];
    queue[0] = start;
    labels[start] = label;
    while (head < tail) {
      const at = queue[head++]!;
      const x = at % width;
      const y = (at - x) / width;
      for (let nextY = Math.max(0, y - 1); nextY <= Math.min(height - 1, y + 1); nextY++) {
        for (let nextX = Math.max(0, x - 1); nextX <= Math.min(width - 1, x + 1); nextX++) {
          const next = nextY * width + nextX;
          if (labels[next] || pixels[next * 4 + 3]! <= visible) continue;
          labels[next] = label;
          queue[tail++] = next;
        }
      }
    }
    sizes.push(tail);
  }
  const large = Float32Array.from(labels, label => label && sizes[label - 1]! >= least ? 1 : 0);
  const near = extreme(large, width, height, Math.max(2, Math.ceil(Math.max(width, height) * 0.025)), Math.max);
  const keep = sizes.map(size => size >= least);
  labels.forEach((label, at) => { if (label && near[at]) keep[label - 1] = true; });
  labels.forEach((label, at) => { if (label && !keep[label - 1]) pixels[at * 4 + 3] = 0; });
}

export interface Ink {
  /** Red, green, blue and alpha of each pixel. */
  pixels: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

/** Makes paper see-through and cuts the picture to the ink. Changes `pixels`. Gives nothing when it finds no writing. */
export function keepInk({ pixels, width, height }: Ink): Ink | undefined {
  const light = new Float32Array(width * height);
  for (let at = 0; at < light.length; at++) {
    const [red, green, blue, alpha] = pixels.subarray(at * 4, at * 4 + 4) as unknown as [number, number, number, number];
    light[at] = alpha ? 0.299 * red + 0.587 * green + 0.114 * blue : 255;
  }
  // The paper is what stays when thin dark lines are filled up. Shadows on it do not count as ink that way.
  let paper: Float32Array | undefined;
  if (Math.min(width, height) >= 16) {
    const radius = Math.max(1, Math.round(Math.max(width, height) * 0.01));
    const filled = (size: number): Float32Array => extreme(extreme(light, width, height, size, Math.max), width, height, size, Math.min);
    paper = filled(radius);
    // The Windows program stops here, and the middle of a thick pen line counts as paper. So look again, further around what is
    // less than half as light as the paper near it: hardly any shadow is.
    const wide = filled(radius * 5);
    const thick = paper.map((value, at) => value < wide[at]! / 2 ? 1 : 0);
    if (thick.includes(1)) {
      const near = extreme(thick, width, height, 3, Math.max);
      paper = paper.map((value, at) => near[at] ? wide[at]! : value);
    }
  }
  let count = 0;
  for (let at = 0; at < light.length; at++) {
    const start = at * 4;
    if (!pixels[start + 3]) continue;
    const ground = Math.max(paper ? paper[at]! : 255, 16);
    pixels[start + 3] = pixels[start + 3]! * Math.max(0, Math.min(1, (0.82 - light[at]! / ground) / 0.22));
    for (let color = start; color < start + 3; color++) pixels[color] = pixels[color]! * 255 / ground;
    if (pixels[start + 3]! > visible) count++;
  }
  if (!count || count > light.length * 0.6) return undefined;
  removeSpecks(pixels, width, height);

  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let at = 0; at < light.length; at++) {
    if (pixels[at * 4 + 3]! <= visible) continue;
    const x = at % width;
    const y = (at - x) / width;
    [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
  }
  if (right < 0) return undefined;
  const cut = { pixels: new Uint8ClampedArray((right - left + 1) * (bottom - top + 1) * 4), width: right - left + 1, height: bottom - top + 1 };
  for (let y = 0; y < cut.height; y++) {
    const from = ((top + y) * width + left) * 4;
    cut.pixels.set(pixels.subarray(from, from + cut.width * 4), y * cut.width * 4);
  }
  return cut;
}

const maxSide = 1600;
const maxPixels = 2_000_000;

/** Reads a photo or scan of a signature and gives it back as a PNG without the paper. Gives nothing when it finds no writing. */
export async function signatureFrom(picture: ImageBitmap): Promise<{ bytes: Uint8Array<ArrayBuffer>; width: number; height: number } | undefined> {
  const canvas = document.createElement('canvas');
  try {
    const { width, height } = picture;
    const scale = Math.min(1, maxSide / Math.max(width, height), Math.sqrt(maxPixels / (width * height)));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const ink = keepInk({ pixels: data, width: canvas.width, height: canvas.height });
    if (!ink) return undefined;
    canvas.width = ink.width;
    canvas.height = ink.height;
    context.putImageData(new ImageData(ink.pixels, ink.width, ink.height), 0, 0);
    const blob = await new Promise<Blob | null>(resolve => { canvas.toBlob(resolve, 'image/png'); });
    if (!blob) throw new Error('Out of memory');
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width: ink.width, height: ink.height };
  } finally {
    canvas.width = canvas.height = 0;
  }
}
