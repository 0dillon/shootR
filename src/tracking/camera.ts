export async function openCamera(video: HTMLVideoElement): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera API unavailable. The page must be served over HTTPS (or localhost).');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30, max: 60 },
      facingMode: 'user',
    },
  }).catch(async (e: unknown) => {
    // Some cameras reject min:30; retry with looser constraints.
    if (e instanceof DOMException && e.name === 'OverconstrainedError') {
      return navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } });
    }
    throw e;
  });
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  if (video.readyState < 2) {
    await new Promise<void>((res) => video.addEventListener('loadeddata', () => res(), { once: true }));
  }
  return stream;
}

export function describeCameraError(e: unknown): string {
  if (e instanceof DOMException) {
    if (e.name === 'NotAllowedError') return 'Camera permission was denied. Allow camera access in the address bar and reload.';
    if (e.name === 'NotFoundError') return 'No camera found.';
    if (e.name === 'NotReadableError') return 'The camera is in use by another application.';
  }
  return e instanceof Error ? e.message : String(e);
}
