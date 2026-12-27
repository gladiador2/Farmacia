export const money = (amount: number) => new Intl.NumberFormat('es-PY', { maximumFractionDigits: 0 }).format(amount)
