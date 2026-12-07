import { useEffect, useState } from "react";
import type { PhotoPosition } from "../../../shared/photoPosition";

export function usePhotoPreview(file: File | null) {
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return preview?.file === file ? preview.url : undefined;
}

// Match object-fit: cover in a square frame, then use the existing upload API.
export async function frameProfilePhoto(source: string, position: PhotoPosition, file?: File | null) {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = source;
  try {
    await image.decode();
  } catch {
    throw new Error("Couldn’t read this photo. Choose a JPG, PNG, or WebP file to frame it.");
  }

  const { naturalWidth: width, naturalHeight: height } = image;
  const edge = Math.min(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(edge, 1024);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Couldn’t frame this photo. Please try again.");

  context.drawImage(image, (width - edge) * position.x / 100, (height - edge) * position.y / 100,
    edge, edge, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, file?.type || "image/webp", 0.9));
  if (!blob) throw new Error("Couldn’t save the framed photo. Please try again.");
  const extension = blob.type === "image/jpeg" ? "jpg" : blob.type.split("/")[1];
  return new File([blob], `${file?.name.replace(/\.[^.]+$/, "") || "profile-picture"}.${extension}`, { type: blob.type });
}
