import type { SifenDocument } from './pos-types'

export const billingDemoSummary = {
  documents: 24,
  issuedTotal: 48_235_000,
  approved: 21,
  contingency: 2,
  rejected: 1,
}

export const billingDemoTrend = [
  { day: 'Lun', amount: 6_800_000 },
  { day: 'Mar', amount: 9_400_000 },
  { day: 'Mié', amount: 11_300_000 },
  { day: 'Jue', amount: 8_700_000 },
  { day: 'Vie', amount: 14_600_000 },
  { day: 'Sáb', amount: 18_200_000 },
  { day: 'Dom', amount: 12_900_000 },
]

export const billingDemoStatus = [
  { label: 'Aprobados', count: 21, percentage: 87.5, kind: 'approved' },
  { label: 'Contingencia', count: 2, percentage: 8.3, kind: 'contingency' },
  { label: 'Rechazados', count: 1, percentage: 4.2, kind: 'rejected' },
] as const

export const billingDemoVat = [
  { label: 'IVA 10%', amount: 31_045_000, percentage: 64.4 },
  { label: 'IVA 5%', amount: 14_820_000, percentage: 30.7 },
  { label: 'Exentas', amount: 2_370_000, percentage: 4.9 },
]

export const billingDemoDocuments: SifenDocument[] = [
  { id: 'demo-1', state: 'approved', cdc: 'DEMO-CDC-001', number: '001-001-0001284', customer: 'Almacén La Esquina', ruc: '80000001-2', total: 1_250_000, date: '19 may · 10:42' },
  { id: 'demo-2', state: 'approved', cdc: 'DEMO-CDC-002', number: '001-001-0001283', customer: 'Farmacia San Blas', ruc: '80000002-0', total: 875_000, date: '19 may · 10:31' },
  { id: 'demo-3', state: 'contingency', cdc: 'DEMO-CDC-003', number: '001-001-0001282', customer: 'Comercial Ñandutí', ruc: '80000003-9', total: 2_480_000, date: '19 may · 10:18' },
  { id: 'demo-4', state: 'approved', cdc: 'DEMO-CDC-004', number: '001-001-0001281', customer: 'Juan Pérez', ruc: '4.321.098-7', total: 340_000, date: '19 may · 09:56' },
  { id: 'demo-5', state: 'rejected', cdc: 'DEMO-CDC-005', number: '001-001-0001280', customer: 'Distribuidora Central', ruc: '80000004-7', total: 3_960_000, date: '19 may · 09:24' },
  { id: 'demo-6', state: 'approved', cdc: 'DEMO-CDC-006', number: '001-001-0001279', customer: 'Mercado Santa Ana', ruc: '80000005-5', total: 1_175_000, date: '19 may · 08:48' },
]
