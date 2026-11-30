// What this phone/browser allows. Both need a secure page: HTTPS, localhost,
// or Chrome's "insecure origins treated as secure" setting (Settings → Phone setup).

/** Live camera inside the page (instead of switching to the camera app). */
export function canUseLiveCamera(): boolean {
  return window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === 'function'
}

/** Can this browser hand an image file to another app (WhatsApp) directly?
 *  Needs a secure page (HTTPS / localhost / the Chrome setting) and file
 *  support in the Web Share API. */
export function canShareFiles(): boolean {
  if (!window.isSecureContext || typeof navigator.canShare !== 'function') return false
  try {
    return navigator.canShare({ files: [new File(['x'], 'test.png', { type: 'image/png' })] })
  } catch {
    return false
  }
}
