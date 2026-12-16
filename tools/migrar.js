'use strict';
/*
 * Migración CashCalendar v1 -> v2.
 * Uso: node tools/migrar.js <data-v1.json> <data-v2.json>
 *
 * - Fusiona las dos patas de cada traspaso en un solo movimiento.
 * - Importes a céntimos enteros.
 * - Los préstamos quedan marcados pendienteConfigurar (falta confirmar
 *   cuenta de cargo y fecha de la próxima cuota; no se genera calendario).
 * - Las cuotas ya existentes quedan pagadas e históricas (su efecto ya
 *   estaba reflejado en v1, no vuelven a bajar cuenta ni deuda).
 * - Solo imprime conteos y si los saldos coinciden con el cálculo v1.
 *   Nunca imprime importes, conceptos ni nombres.
 */
const fs = require('fs');
const core = require('../public/core.js');

function main() {
  const [entrada, salida] = process.argv.slice(2);
  if (!entrada || !salida) {
    console.error('Uso: node tools/migrar.js <data-v1.json> <data-v2.json>');
    process.exit(2);
  }
  const v1 = JSON.parse(fs.readFileSync(entrada, 'utf8'));
  if (v1.version === 2) {
    console.error('El fichero de entrada ya es v2; no hay nada que migrar.');
    process.exit(2);
  }
  const v2 = core.migrarV1(v1);
  const errores = core.validarDatos(v2);
  if (errores.length) {
    console.error('La migración produjo datos no válidos:');
    errores.forEach(e => console.error(' - ' + e));
    process.exit(1);
  }
  fs.writeFileSync(salida, JSON.stringify(v2, null, 1), 'utf8');

  const porTipo = {};
  v2.movimientos.forEach(m => { porTipo[m.tipo] = (porTipo[m.tipo] || 0) + 1; });
  const saldosAntes = core.saldosV1(v1);
  const saldosDespues = core.calcSaldos(v2, '2999-12-31', { incluirPrevistos: true });
  const coinciden = Object.keys(saldosAntes)
    .every(id => saldosAntes[id] === saldosDespues[id]);

  console.log('Migración v1 -> v2 terminada');
  console.log('  cuentas:     ' + v2.cuentas.length);
  console.log('  préstamos:   ' + v2.prestamos.length +
    ' (pendientes de configurar: ' +
    v2.prestamos.filter(p => p.pendienteConfigurar).length + ')');
  console.log('  movimientos: ' + (v1.movimientos || []).length + ' en v1 -> ' +
    v2.movimientos.length + ' en v2 ' + JSON.stringify(porTipo));
  console.log('  saldos coinciden con el cálculo v1: ' + (coinciden ? 'SÍ' : 'NO'));
  if (!coinciden) process.exit(1);
}

main();
