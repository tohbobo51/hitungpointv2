export type PaymentGateway = 'binderpay' | 'midtrans' | 'duitku' | 'ipaymu'

/** BinderPay menjadi gateway utama; provider lama tetap bisa dipilih lewat PAYMENT_GATEWAY. */
export function getActivePaymentGateway(): PaymentGateway {
  const gateway = process.env.PAYMENT_GATEWAY?.trim().toLowerCase()
  if (gateway === 'midtrans' || gateway === 'duitku' || gateway === 'ipaymu' || gateway === 'binderpay') return gateway
  return 'binderpay'
}
