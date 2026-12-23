// Checks that each image really loads. Browsers let any page display images from other
// sites (unlike reading their HTML, which CORS blocks), so an <img> load test works here.

const TIMEOUT_MS = 8000;

export function checkImage(url, timeout = TIMEOUT_MS) {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => {
      img.src = '';
      resolve({ status: 'timeout' });
    }, timeout);
    img.onload = () => {
      clearTimeout(timer);
      resolve({ status: 'ok', width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve({ status: 'broken' });
    };
    img.src = url;
  });
}

/** Fills in `status` (ok, broken, timeout or unchecked) on every image of the page. */
export async function checkImages(images) {
  await Promise.all(images.map(async (image) => {
    if (!image.url) {
      image.status = 'unchecked';
      return;
    }
    Object.assign(image, await checkImage(image.url));
  }));
  return images;
}
