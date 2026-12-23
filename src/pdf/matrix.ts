/** A PDF matrix [a b c d e f]: x' = ax + cy + e, y' = bx + dy + f. */
export type Matrix = readonly [number, number, number, number, number, number];

/** Does `first`, then `second`. */
export function multiply(first: Matrix, second: Matrix): Matrix {
  const [a, b, c, d, e, f] = first;
  const [g, h, i, j, k, l] = second;
  return [a * g + b * i, a * h + b * j, c * g + d * i, c * h + d * j, e * g + f * i + k, e * h + f * j + l];
}

export function apply([a, b, c, d, e, f]: Matrix, x: number, y: number): [number, number] {
  return [a * x + c * y + e, b * x + d * y + f];
}

/** A turn by a multiple of 90 degrees, against the clock. */
export function quarterTurn(degrees: number): Matrix {
  const turn = ((degrees % 360) + 360) % 360;
  return turn === 90 ? [0, 1, -1, 0, 0, 0] : turn === 180 ? [-1, 0, 0, -1, 0, 0] : turn === 270 ? [0, -1, 1, 0, 0, 0] : [1, 0, 0, 1, 0, 0];
}

/** A turn by any angle, against the clock. */
export function turnBy(degrees: number): Matrix {
  if (degrees % 90 === 0) return quarterTurn(degrees);
  const [cos, sin] = [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];
  return [cos, sin, -sin, cos, 0, 0];
}

/** A number as a PDF reader accepts it: never 1e-7. */
export const number = (value: number): string => String(Number(value.toFixed(5)));

export const operator = (matrix: Matrix): string => `${matrix.map(number).join(' ')} cm`;
