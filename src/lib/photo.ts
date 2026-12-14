/**
 * Shrinks a camera photo in the browser before it is uploaded. Phones produce
 * 3-12 MB files, more than a request can carry; 1600px on the long side is
 * still plenty to show a scratch or a dent and usually lands under 500 KB.
 */
export const PHOTO_MAX_EDGE = 1600;
export const PHOTO_MAX_UPLOAD_BYTES = 3_500_000;

export function fitWithin(width: number, height: number, maxEdge = PHOTO_MAX_EDGE) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function toSmallJpeg(file: File): Promise<File | null> {
  try {
    // "from-image" keeps portrait photos the right way up.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff"; // JPEG has no transparency
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.8));
    return blob ? new File([blob], "photo.jpg", { type: "image/jpeg" }) : null;
  } catch {
    return null; // this browser can't decode the format
  }
}

/** Swaps the named file in the form for its shrunk copy. Throws a message fit to show the user. */
export async function shrinkPhotoField(data: FormData, field: string): Promise<FormData> {
  const file = data.get(field);
  if (!(file instanceof File) || file.size === 0) return data;

  const small = await toSmallJpeg(file);
  if (!small && /hei[cf]/i.test(file.type)) {
    throw new Error("This browser can't read HEIC photos. Choose a JPEG instead.");
  }
  const upload = small && (small.size < file.size || /hei[cf]/i.test(file.type)) ? small : file;
  if (upload.size > PHOTO_MAX_UPLOAD_BYTES) {
    throw new Error("That photo is too large to upload. Try a smaller one.");
  }
  data.set(field, upload);
  return data;
}
