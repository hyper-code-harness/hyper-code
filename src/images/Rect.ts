/**
 * A rectangle in an image, from its top left corner. Pixels are those of the original, or, with `of`, those of a smaller
 * copy whose longest side is `of` (400 for the thumbnail of an attached image).
 */
export type Rect = { x: number; y: number; width: number; height: number; of?: number };
