export type PaymentGateway = 'midtrans' | 'duitku' | 'ipaymu'

/** Midtrans menjadi gateway baru secara default; PAYMENT_GATEWAY=duitku mengaktifkan kembali Duitku. */
export function getActivePaymentGateway(): PaymentGateway {
  const gateway = process.env.PAYMENT_GATEWAY?.trim().toLowerCase()
  return gateway === 'duitku' || gateway === 'ipaymu' ? gateway : 'midtrans'
}
