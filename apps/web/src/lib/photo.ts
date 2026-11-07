/**
 * Photos taken during an alert are shrunk on the phone first (longest side 1600 px, JPEG),
 * so they upload in seconds on slow mobile data and stay small on the server.
 */
export async function shrinkPhoto(file: Blob, max = 1600, strict = false): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("photo"))), "image/jpeg", 0.8),
    );
  } catch (err) {
    // Strict (feed): redrawing is what removes the photo's location data, so never send the original.
    if (strict) throw err;
    return file; // an old browser: send it as it is (the server takes up to 3 MB)
  }
}

export function uploadPhoto(alertId: string, photo: Blob): Promise<void> {
  return sendImage(`/api/alerts/${alertId}/photos`, photo);
}

/** The one photo of a feed post, while it waits for review. */
export function uploadFeedPhoto(postId: string, photo: Blob): Promise<void> {
  return sendImage(`/api/feed/posts/${postId}/photo`, photo);
}

/** The vehicle's number plate on her safe trip (replaces an earlier one). */
export function uploadPlatePhoto(tripId: string, photo: Blob): Promise<void> {
  return sendImage(`/api/trips/${tripId}/photo`, photo);
}

async function sendImage(url: string, photo: Blob): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "X-SafeMate": "1", "Content-Type": photo.type || "image/jpeg" },
    body: photo,
  });
  if (!res.ok) throw Object.assign(new Error("photo_upload"), { status: res.status });
}
