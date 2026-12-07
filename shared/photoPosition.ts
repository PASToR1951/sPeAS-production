import type { PhotoPosition } from "../Deno/shared/photoPosition";

export type { PhotoPosition };
export const CENTER_PHOTO_POSITION: PhotoPosition = { x: 50, y: 50 };

export function photoObjectPosition(position?: PhotoPosition | null) {
  return position ? `${position.x}% ${position.y}%` : undefined;
}
