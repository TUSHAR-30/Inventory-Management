// Links to reach the shop: phone, WhatsApp, maps (customer site).

export const oneLine = (address: string) => address.replace(/\s*\n\s*/g, ', ')

export function mapsUrl(name: string, address: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${address}`)}`
}

export const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`

/** wa.me link with a ready-typed message. Indian 10-digit numbers get +91. */
export function whatsappHref(phone: string, text: string) {
  let digits = phone.replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1)
  if (digits.length === 10) digits = `91${digits}`
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
}
