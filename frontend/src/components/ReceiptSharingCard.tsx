import { useState } from 'react'
import { canShareFiles, canUseLiveCamera } from '../lib/device'
import { Card } from './ui'

/** Settings: does this phone get the in-app camera and one-tap receipt sharing?
 *  Both need a secure page; over plain http:// one Chrome setting fixes it. */
export function ReceiptSharingCard() {
  const [camera] = useState(canUseLiveCamera)
  const [share] = useState(canShareFiles)
  const origin = window.location.origin
  const insecure = !window.isSecureContext

  const row = (ok: boolean, good: string, bad: string) => (
    <li className={ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
      {ok ? '✓ ' : '✗ '}{ok ? good : bad}
    </li>
  )

  return (
    <Card className="space-y-2 text-sm">
      <p className="font-semibold">Phone setup</p>
      <ul className="space-y-1">
        {row(camera, 'Camera opens inside the app', 'Camera opens the phone’s camera app (the page can reload while it is open)')}
        {row(share, '“Share receipt” sends the image to WhatsApp in one tap', 'Receipts are shared by long-pressing the image')}
      </ul>
      {!(camera && share) && (
        <>
          {!insecure && (
            <p className="text-stone-500">This browser doesn’t support it. Use Chrome on Android.</p>
          )}
          {insecure && (
            <div className="rounded-xl bg-stone-50 p-3 dark:bg-stone-800/50">
              <p className="mb-2 font-medium">One-time fix in Chrome on this phone:</p>
              <ol className="list-decimal space-y-1 pl-5 text-stone-700 dark:text-stone-300">
                <li>Open a new tab and go to <code className="font-mono text-xs">chrome://flags</code></li>
                <li>Search for <strong>insecure origins treated as secure</strong></li>
                <li>
                  Type this address in the box:{' '}
                  <code className="rounded bg-white px-1 py-0.5 font-mono text-xs select-all ring-1 ring-stone-300 dark:bg-stone-900 dark:ring-stone-700">{origin}</code>
                </li>
                <li>Set it to <strong>Enabled</strong> and tap <strong>Relaunch</strong></li>
              </ol>
              <p className="mt-2 text-xs text-stone-500">
                Only this shop’s address is affected. Come back here afterwards: this card should show a ✓.
              </p>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
