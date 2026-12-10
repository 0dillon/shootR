export async function openCamera(video: HTMLVideoElement): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera API unavailable. The page must be served over HTTPS (or localhost).');
  }
  // Mobile browsers (especially iOS Safari during screen recording) ignore loose `ideal`
  // sizes and open 720p+ unless `max` is set; <=480px is still >2x MediaPipe's 224x224 input.
  const isMobile = typeof window !== 'undefined' && Math.min(window.innerWidth, window.innerHeight) < 600;
  const videoConstraints: MediaTrackConstraints = isMobile
    ? { width: { ideal: 320, max: 480 }, height: { ideal: 240, max: 480 }, frameRate: { ideal: 30, max: 30 }, facingMode: 'user' }
    : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 60 }, facingMode: 'user' };
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: videoConstraints,
  }).catch(async (e: unknown) => {
    // Some cameras reject max/frameRate constraints; retry with looser constraints.
    if (e instanceof DOMException && e.name === 'OverconstrainedError') {
      return navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: isMobile ? 320 : 1280 }, height: { ideal: isMobile ? 240 : 720 }, facingMode: 'user' },
      });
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
