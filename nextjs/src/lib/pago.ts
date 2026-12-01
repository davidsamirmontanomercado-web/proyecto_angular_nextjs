// =============================================================================
// Datos de la cuenta receptora de transferencias (plataforma)
// -----------------------------------------------------------------------------
// El comprador transfiere a la cuenta de la plataforma. El administrador debe
// verificar el abono y realizar manualmente cualquier desembolso o devolución
// desde el banco; esta configuración no conecta una API bancaria.
//
// Se configuran por variables de entorno para no exponer datos bancarios en el
// código ni en el repositorio:
//   PAGO_BANCO, PAGO_TIPO_CUENTA, PAGO_NUMERO_CUENTA, PAGO_TITULAR, PAGO_NIT,
//   PAGO_NEQUI, PAGO_DAVIPLATA
// =============================================================================

export interface InfoPagoTransferencia {
  banco: string;
  tipoCuenta: string;
  numeroCuenta: string;
  titular: string;
  nit?: string;
  nequi?: string;
  daviplata?: string;
}

/** Devuelve los datos de la cuenta receptora, o null si no hay ninguno configurado. */
export function getInfoPagoTransferencia(): InfoPagoTransferencia | null {
  const banco = (process.env.PAGO_BANCO || '').trim();
  const tipoCuenta = (process.env.PAGO_TIPO_CUENTA || '').trim();
  const numeroCuenta = (process.env.PAGO_NUMERO_CUENTA || '').trim();
  const titular = (process.env.PAGO_TITULAR || '').trim();
  const nit = (process.env.PAGO_NIT || '').trim();
  const nequi = (process.env.PAGO_NEQUI || '').trim();
  const daviplata = (process.env.PAGO_DAVIPLATA || '').trim();

  // Sin ningún medio de recepción configurado no hay nada que mostrar.
  if (!numeroCuenta && !nequi && !daviplata) return null;

  // Si sólo se recibe por Nequi/Daviplata no debe mostrarse banco ni tipo de
  // cuenta bancaria (evita datos que no aplican).
  const tieneCuentaBancaria = !!numeroCuenta;

  return {
    banco: tieneCuentaBancaria ? banco || 'Bancolombia' : banco,
    tipoCuenta: tieneCuentaBancaria ? tipoCuenta || 'Ahorros' : tipoCuenta,
    numeroCuenta,
    titular: titular || 'LiveMarket',
    ...(nit ? { nit } : {}),
    ...(nequi ? { nequi } : {}),
    ...(daviplata ? { daviplata } : {}),
  };
}
