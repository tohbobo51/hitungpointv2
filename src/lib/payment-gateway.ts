export type PaymentGateway = 'midtrans' | 'duitku'

/** Midtrans menjadi gateway baru secara default; PAYMENT_GATEWAY=duitku mengaktifkan kembali Duitku. */
export function getActivePaymentGateway(): PaymentGateway {
  return process.env.PAYMENT_GATEWAY?.trim().toLowerCase() === 'duitku' ? 'duitku' : 'midtrans'
}
