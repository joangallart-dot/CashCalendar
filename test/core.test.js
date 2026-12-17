'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../public/core.js');

function datosBase() {
  return {
    version: 2,
    cuentas: [
      { id: 'c1', nombre: 'Banco', saldoInicialCents: 100000, fechaCorte: null },
      { id: 'c2', nombre: 'Ahorro', saldoInicialCents: 50000, fechaCorte: null }
    ],
    prestamos: [],
    movimientos: []
  };
}
function mov(extra) {
  return Object.assign({
    id: C.uid('m'), fecha: '2026-12-10', orden: 0, tipo: 'gasto',
    concepto: 'Prueba', importeCents: 1000, cuentaId: 'c1'
  }, extra);
}

test('traspaso: un movimiento, no cuenta como ingreso/gasto y no descuadra', () => {
  const d = datosBase();
  const t = mov({ tipo: 'traspaso', cuentaId: 'c1', cuentaDestinoId: 'c2', importeCents: 20000 });
  d.movimientos.push(t);
  let saldos = C.calcSaldos(d, '2026-12-31');
  assert.equal(saldos.c1, 80000);
  assert.equal(saldos.c2, 70000);
  assert.equal(saldos.c1 + saldos.c2, 150000); // total intacto
  const tot = C.totalesMes(d, '2026-12-01');
  assert.equal(tot.ingresosCents, 0);
  assert.equal(tot.gastosCents, 0);
  assert.equal(tot.balanceCents, 0);
  assert.equal(C.totalDiaCents(d, '2026-12-10'), 0);

  // Moverlo de día: sigue entero, saldos iguales.
  C.moverMovimiento(d, t.id, '2026-12-15', 0);
  assert.equal(d.movimientos.length, 1);
  assert.equal(d.movimientos[0].fecha, '2026-12-15');
  saldos = C.calcSaldos(d, '2026-12-31');
  assert.equal(saldos.c1 + saldos.c2, 150000);

  // Editar importe y cuentas: sigue sin descuadrar.
  t.importeCents = 30000; t.cuentaId = 'c2'; t.cuentaDestinoId = 'c1';
  saldos = C.calcSaldos(d, '2026-12-31');
  assert.equal(saldos.c1, 130000);
  assert.equal(saldos.c2, 20000);

  // Borrar: desaparece entero, sin pata huérfana.
  d.movimientos = d.movimientos.filter(m => m.id !== t.id);
  saldos = C.calcSaldos(d, '2026-12-31');
  assert.equal(saldos.c1, 100000);
  assert.equal(saldos.c2, 50000);
});

test('saldo de hoy excluye movimientos futuros; la previsión los incluye', () => {
  const d = datosBase();
  d.movimientos.push(mov({ fecha: '2026-12-20', importeCents: 5000 })); // gasto futuro
  d.movimientos.push(mov({ fecha: '2026-12-05', tipo: 'ingreso', importeCents: 7000 }));
  const hoy = C.calcSaldos(d, '2026-12-16', { incluirPrevistos: false });
  assert.equal(hoy.c1, 107000);
  const prev = C.calcSaldos(d, '2026-12-31', { incluirPrevistos: true });
  assert.equal(prev.c1, 102000);
});

test('fecha de corte: lo anterior ya está en el saldo inicial', () => {
  const d = datosBase();
  d.cuentas[0].fechaCorte = '2026-12-01';
  d.movimientos.push(mov({ fecha: '2026-11-15', importeCents: 9999 }));
  d.movimientos.push(mov({ fecha: '2026-12-02', importeCents: 1000 }));
  assert.equal(C.calcSaldos(d, '2026-12-31').c1, 99000);
});

test('generación de cuotas: última ajustada y suma exacta', () => {
  const p = { id: 'p1', nombre: 'Coche', cuotaCents: 30000, diaPago: 5, cuentaCargoId: 'c1' };
  const cuotas = C.generarCuotas(p, 100000, '2027-01-05');
  assert.equal(cuotas.length, 4);
  assert.deepEqual(cuotas.map(c => c.importeCents), [30000, 30000, 30000, 10000]);
  assert.equal(cuotas.reduce((s, c) => s + c.importeCents, 0), 100000);
  assert.deepEqual(cuotas.map(c => c.fecha),
    ['2027-01-05', '2027-02-05', '2027-03-05', '2027-04-05']);
  assert.ok(cuotas.every(c => c.estado === 'previsto' && c.cuentaId === 'c1'));
});

test('cuotas con día 31: febrero recorta y marzo vuelve al 31', () => {
  const p = { id: 'p1', nombre: 'X', cuotaCents: 10000, diaPago: 31, cuentaCargoId: 'c1' };
  const cuotas = C.generarCuotas(p, 40000, '2027-01-31');
  assert.deepEqual(cuotas.map(c => c.fecha),
    ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  // Año bisiesto
  const bisiesto = C.generarCuotas(p, 20000, '2028-01-31');
  assert.equal(bisiesto[1].fecha, '2028-02-29');
});

test('cuota prevista no baja el saldo de hoy, sí la previsión; pagada baja cuenta y deuda', () => {
  const d = datosBase();
  const p = {
    id: 'p1', nombre: 'Coche', capitalPendienteCents: 60000, cuotaCents: 20000,
    diaPago: 5, primeraCuotaFecha: '2027-01-05', cuentaCargoId: 'c1'
  };
  d.prestamos.push(p);
  assert.equal(C.regenerarCuotas(d, 'p1'), 3);
  const r = C.resumen(d, '2026-12-16', '2027-01-31');
  assert.equal(r.saldosHoy.c1, 100000);          // hoy intacto
  assert.equal(r.saldosPrevistos.c1, 80000);     // previsión fin de enero
  assert.equal(r.deudaHoyCents, 60000);
  assert.equal(r.deudaPrevistaCents, 40000);
  assert.equal(r.patrimonioHoyCents, 150000 - 60000);
  assert.equal(C.proximaCuota(d, 'p1').fecha, '2027-01-05');

  // Al llegar la fecha, se paga sola y baja cuenta y deuda.
  assert.equal(C.autoPagarCuotas(d, '2027-01-05'), 1);
  const r2 = C.resumen(d, '2027-01-05', '2027-01-31');
  assert.equal(r2.saldosHoy.c1, 80000);
  assert.equal(r2.deudaHoyCents, 40000);
  // Cuenta en el total del día y en los gastos/cuotas del mes.
  assert.equal(C.totalDiaCents(d, '2027-01-05'), -20000);
  const tot = C.totalesMes(d, '2027-01-01');
  assert.equal(tot.cuotasCents, 20000);
  assert.equal(tot.cuotasPagadasCents, 20000);
  assert.equal(tot.balanceCents, -20000);
});

test('cuota marcada a mano como prevista no se autopaga', () => {
  const d = datosBase();
  d.prestamos.push({
    id: 'p1', nombre: 'X', capitalPendienteCents: 20000, cuotaCents: 20000,
    diaPago: 5, primeraCuotaFecha: '2026-12-05', cuentaCargoId: 'c1'
  });
  C.regenerarCuotas(d, 'p1');
  const cuota = d.movimientos[0];
  C.marcarCuota(d, cuota.id, 'previsto'); // manual
  assert.equal(C.autoPagarCuotas(d, '2026-12-16'), 0);
  assert.equal(cuota.estado, 'previsto');
  C.marcarCuota(d, cuota.id, 'pagado');
  assert.equal(C.calcSaldos(d, '2026-12-16').c1, 80000);
});

test('regenerar conserva pagadas y editadas, y reparte el resto', () => {
  const d = datosBase();
  const p = {
    id: 'p1', nombre: 'X', capitalPendienteCents: 90000, cuotaCents: 30000,
    diaPago: 5, primeraCuotaFecha: '2026-11-05', cuentaCargoId: 'c1'
  };
  d.prestamos.push(p);
  C.regenerarCuotas(d, 'p1');
  C.autoPagarCuotas(d, '2026-12-16'); // paga la de noviembre y diciembre
  const editada = C.cuotasDePrestamo(d, 'p1').find(c => c.estado === 'previsto');
  editada.importeCents = 10000; editada.capitalCents = 10000;
  editada.interesesCents = 0; editada.editada = true;
  // Sube la cuota a 400: quedan 900-600-100=200 -> una cuota de 200 tras la editada
  p.cuotaCents = 40000;
  C.regenerarCuotas(d, 'p1');
  const cuotas = C.cuotasDePrestamo(d, 'p1');
  assert.equal(cuotas.reduce((s, c) => s + c.importeCents, 0), 90000);
  assert.equal(cuotas.filter(c => c.estado === 'pagado').length, 2);
  assert.ok(cuotas.some(c => c.editada && c.importeCents === 10000));
});

test('totales día/mes/año', () => {
  const d = datosBase();
  d.movimientos.push(
    mov({ fecha: '2026-12-01', tipo: 'ingreso', importeCents: 150000 }),
    mov({ fecha: '2026-12-01', importeCents: 1000 }),
    mov({ fecha: '2026-12-02', importeCents: 2000 }),
    mov({ fecha: '2026-11-15', importeCents: 4000 }),
    mov({ fecha: '2027-01-10', tipo: 'ingreso', importeCents: 150000 })
  );
  assert.equal(C.totalDiaCents(d, '2026-12-01'), 149000);
  const dic = C.totalesMes(d, '2026-12-20');
  assert.equal(dic.ingresosCents, 150000);
  assert.equal(dic.gastosCents, 3000);
  assert.equal(dic.balanceCents, 147000);
  const anio = C.totalesAnio(d, 2026);
  assert.equal(anio.length, 12);
  assert.equal(anio[10].gastosCents, 4000);  // noviembre
  assert.equal(anio[11].balanceCents, 147000); // diciembre
});

test('reordenar dentro del día y mover entre días mantiene el orden', () => {
  const d = datosBase();
  const a = mov({ concepto: 'A', orden: 0 });
  const b = mov({ concepto: 'B', orden: 1 });
  const c = mov({ concepto: 'C', orden: 2 });
  d.movimientos.push(a, b, c);
  C.reordenarEnDia(d, c.id, -1);
  assert.deepEqual(C.movimientosDeDia(d, '2026-12-10').map(m => m.concepto), ['A', 'C', 'B']);
  C.moverMovimiento(d, a.id, '2026-12-11', 0);
  assert.deepEqual(C.movimientosDeDia(d, '2026-12-10').map(m => m.concepto), ['C', 'B']);
  assert.deepEqual(C.movimientosDeDia(d, '2026-12-11').map(m => m.concepto), ['A']);
});

test('conceptos: autocompletado propone tipo y cuenta de la última vez', () => {
  const d = datosBase();
  d.movimientos.push(
    mov({ concepto: 'Bar', fecha: '2026-12-01', cuentaId: 'c1' }),
    mov({ concepto: 'BAR', fecha: '2026-12-03', cuentaId: 'c2' }),
    mov({ concepto: 'Nómina', tipo: 'ingreso', fecha: '2026-12-01' })
  );
  const sug = C.sugerenciaParaConcepto(d, 'bar');
  assert.equal(sug.cuentaId, 'c2');
  assert.equal(sug.tipo, 'gasto');
  assert.equal(sug.veces, 2);
  assert.equal(C.conceptosSugeridos(d).length, 2);
});

test('migración v1->v2: fusiona traspasos y los saldos coinciden con v1', () => {
  const v1 = {
    cuentas: [
      { id: 'c1', nombre: 'Banco', saldoInicial: 1000.50, activo: true },
      { id: 'c2', nombre: 'Ahorro', saldoInicial: 200, activo: true }
    ],
    prestamos: [
      { id: 'p1', nombre: 'Préstamo', capInicial: 5000, capPendiente: 5000, cuota: 150.25, diaPago: 5, activo: true }
    ],
    movimientos: [
      { id: 'm1', fecha: '2026-11-01', concepto: 'Ingreso', importe: 1200, tipo: 'ingreso', cuentaId: 'c1' },
      { id: 'm2', fecha: '2026-11-02', concepto: 'Compra', importe: -33.33, tipo: 'gasto', cuentaId: 'c1' },
      { id: 'm3', traspasoId: 't1', fecha: '2026-11-03', concepto: 'TRASPASO A Ahorro', importe: -100, tipo: 'traspaso', cuentaId: 'c1' },
      { id: 'm4', traspasoId: 't1', fecha: '2026-11-03', concepto: 'TRASPASO DESDE Banco', importe: 100, tipo: 'traspaso', cuentaId: 'c2' },
      { id: 'm5', fecha: '2026-11-05', concepto: 'Cuota', importe: -150.25, tipo: 'prestamo', cuentaId: 'c1', prestamoId: 'p1' }
    ]
  };
  const d = C.migrarV1(v1);
  assert.equal(d.version, 2);
  assert.equal(d.movimientos.length, 4); // 5 - 1 pata fusionada
  const traspaso = d.movimientos.find(m => m.tipo === 'traspaso');
  assert.equal(traspaso.cuentaId, 'c1');
  assert.equal(traspaso.cuentaDestinoId, 'c2');
  assert.equal(traspaso.importeCents, 10000);
  // Saldos v2 (todo hasta fecha lejana) == saldos v1
  assert.deepEqual(C.calcSaldos(d, '2999-12-31'), C.saldosV1(v1));
  // Préstamo migrado: deuda = capInicial - cuota pagada, pendiente de configurar
  const p = d.prestamos[0];
  assert.equal(p.capitalPendienteCents, 484975);
  assert.equal(p.pendienteConfigurar, true);
  assert.equal(p.cuentaCargoId, null);
  assert.equal(C.deudaPrestamo(d, p, '2026-12-16'), 484975);
  // La cuota histórica queda pagada y no vuelve a bajar la cuenta
  const cuota = d.movimientos.find(m => m.tipo === 'prestamo');
  assert.equal(cuota.estado, 'pagado');
  assert.equal(cuota.historica, true);
  assert.deepEqual(C.validarDatos(d), []);
});

test('validación detecta datos rotos', () => {
  const d = datosBase();
  d.movimientos.push(mov({ cuentaId: 'no-existe' }));
  d.movimientos.push(mov({ tipo: 'traspaso', cuentaId: 'c1', cuentaDestinoId: 'c1' }));
  const errores = C.validarDatos(d);
  assert.ok(errores.length >= 2);
});

test('amortización con TIN: reparto capital/intereses y cierre a cero', () => {
  const p = { id: 'p1', nombre: 'Coche', cuotaCents: 20000, diaPago: 5, cuentaCargoId: 'c1', tinAnual: 6 };
  const tabla = C.tablaAmortizacion(p, 240000, '2026-12-05');
  assert.equal(tabla.ok, true);
  assert.equal(tabla.cuotas.length, 13);
  assert.equal(tabla.fechaFin, '2027-12-05');
  // Primera cuota: intereses = 2400 € * 6% / 12 = 12 €; resto capital.
  assert.equal(tabla.cuotas[0].interesesCents, 1200);
  assert.equal(tabla.cuotas[0].capitalCents, 18800);
  assert.equal(tabla.cuotas[0].pendienteTrasCents, 221200);
  // La suma de capitales es el capital y la última cierra a cero exacto.
  assert.equal(tabla.cuotas.reduce((s, f) => s + f.capitalCents, 0), 240000);
  assert.equal(tabla.cuotas[12].pendienteTrasCents, 0);
  assert.ok(tabla.cuotas[12].cuotaCents < 20000); // última ajustada
  assert.equal(tabla.totalCuotasCents, 240000 + tabla.totalInteresesCents);
  assert.ok(tabla.totalInteresesCents > 0);
  // Cada fila: capital + intereses = cuota, pendiente baja solo por capital.
  let pendiente = 240000;
  tabla.cuotas.forEach(f => {
    assert.equal(f.capitalCents + f.interesesCents, f.cuotaCents);
    pendiente -= f.capitalCents;
    assert.equal(f.pendienteTrasCents, pendiente);
  });
  // Sin TIN: intereses 0 y toda la cuota es capital (modelo anterior).
  const sinTin = C.tablaAmortizacion({ ...p, tinAnual: null }, 240000, '2026-12-05');
  assert.equal(sinTin.cuotas.length, 12);
  assert.ok(sinTin.cuotas.every(f => f.interesesCents === 0 && f.capitalCents === f.cuotaCents));
});

test('cuota que no cubre los intereses: detectada, sin calendario infinito', () => {
  const p = { id: 'p1', nombre: 'X', cuotaCents: 1000, diaPago: 5, cuentaCargoId: 'c1', tinAnual: 12 };
  const tabla = C.tablaAmortizacion(p, 240000, '2027-01-05');
  assert.equal(tabla.ok, false);
  assert.equal(tabla.error, 'cuota_insuficiente');
  assert.equal(tabla.interesesPrimerMesCents, 2400);
  assert.deepEqual(C.generarCuotas(p, 240000, '2027-01-05'), []);
  // Regenerar con cuota insuficiente no toca los datos existentes.
  const d = datosBase();
  const prestamo = { ...p, capitalPendienteCents: 240000, primeraCuotaFecha: '2027-01-05', cuotaCents: 30000 };
  d.prestamos.push(prestamo);
  assert.ok(C.regenerarCuotas(d, 'p1') > 0);
  const antes = d.movimientos.length;
  prestamo.cuotaCents = 1000; // pasa a insuficiente
  assert.equal(C.regenerarCuotas(d, 'p1'), -1);
  assert.equal(d.movimientos.length, antes);
});

test('con TIN la deuda baja solo por el capital; la cuenta baja la cuota entera', () => {
  const d = datosBase();
  const p = {
    id: 'p1', nombre: 'Coche', capitalPendienteCents: 240000, cuotaCents: 20000,
    diaPago: 5, primeraCuotaFecha: '2026-12-05', cuentaCargoId: 'c1', tinAnual: 6
  };
  d.prestamos.push(p);
  assert.equal(C.regenerarCuotas(d, 'p1'), 13);
  assert.deepEqual(C.validarDatos(d), []);
  // Prevista: saldo de hoy intacto, deuda de hoy intacta.
  let r = C.resumen(d, '2026-12-01', '2026-12-31');
  assert.equal(r.saldosHoy.c1, 100000);
  assert.equal(r.deudaHoyCents, 240000);
  assert.equal(r.saldosPrevistos.c1, 80000);       // previsión: sale la cuota entera
  assert.equal(r.deudaPrevistaCents, 221200);      // deuda: baja solo el capital
  // Pagada: cuenta -200 €, deuda -188 €.
  assert.equal(C.autoPagarCuotas(d, '2026-12-05'), 1);
  r = C.resumen(d, '2026-12-05', '2026-12-31');
  assert.equal(r.saldosHoy.c1, 80000);
  assert.equal(r.deudaHoyCents, 221200);
  // Ficha de amortización: progreso y pendiente tras cada cuota.
  const ficha = C.amortizacionPrestamo(d, p, '2026-12-05');
  assert.equal(ficha.numCuotas, 13);
  assert.equal(ficha.numPagadas, 1);
  assert.equal(ficha.pagadoCapitalCents, 18800);
  assert.ok(Math.abs(ficha.progreso - 18800 / 240000) < 1e-9);
  assert.equal(ficha.filas[0].pendienteTrasCents, 221200);
  assert.equal(ficha.filas[12].pendienteTrasCents, 0);
  assert.equal(ficha.fechaFin, '2027-12-05');
});

test('datos antiguos sin TIN ni capitalCents siguen igual', () => {
  const d = datosBase();
  const p = { id: 'p1', nombre: 'Viejo', capitalPendienteCents: 60000, cuotaCents: 20000, diaPago: 5, primeraCuotaFecha: '2026-11-05', cuentaCargoId: 'c1' };
  d.prestamos.push(p);
  d.movimientos.push(mov({
    tipo: 'prestamo', prestamoId: 'p1', estado: 'pagado',
    fecha: '2026-11-05', importeCents: 20000 // sin capitalCents ni interesesCents
  }));
  assert.equal(C.deudaPrestamo(d, p, '2026-12-16'), 40000);
  assert.equal(C.capitalCuotaCents(d.movimientos[0]), 20000);
  assert.equal(C.interesesCuotaCents(d.movimientos[0]), 0);
  assert.deepEqual(C.validarDatos(d), []);
});

test('serie mensual: saldos, deuda y patrimonio a fin de mes con previstos', () => {
  const d = datosBase();
  const p = {
    id: 'p1', nombre: 'Coche', capitalPendienteCents: 240000, cuotaCents: 20000,
    diaPago: 5, primeraCuotaFecha: '2026-12-05', cuentaCargoId: 'c1', tinAnual: 6
  };
  d.prestamos.push(p);
  C.regenerarCuotas(d, 'p1');
  d.movimientos.push(
    mov({ fecha: '2026-11-10', tipo: 'ingreso', importeCents: 100000 }),
    mov({ fecha: '2026-12-20', importeCents: 10000 }) // gasto futuro
  );
  const serie = C.serieMensual(d, '2026-11-01', '2027-02-01', '2026-12-16');
  assert.equal(serie.length, 4);
  assert.deepEqual(serie.map(s => s.mes), ['2026-11', '2026-12', '2027-01', '2027-02']);
  // Noviembre (pasado): saldo real, deuda entera.
  assert.equal(serie[0].esFuturo, false);
  assert.equal(serie[0].saldos.c1, 200000);
  assert.equal(serie[0].deudas.p1, 240000);
  assert.equal(serie[0].patrimonioCents, 250000 - 240000);
  // Diciembre (fin de mes futuro): previsión con cuota y gasto futuro.
  assert.equal(serie[1].esFuturo, true);
  assert.equal(serie[1].saldos.c1, 200000 - 20000 - 10000);
  assert.equal(serie[1].deudas.p1, 221200); // baja solo capital
  assert.equal(serie[1].ingresosCents, 0);
  assert.equal(serie[1].gastosCents, 10000);
  assert.equal(serie[1].cuotasCents, 20000);
  assert.equal(serie[1].balanceCents, -30000);
  // Enero y febrero: la deuda sigue bajando por el capital de cada cuota.
  assert.ok(serie[2].deudas.p1 < serie[1].deudas.p1);
  assert.ok(serie[3].deudas.p1 < serie[2].deudas.p1);
  assert.equal(serie[3].patrimonioCents,
    serie[3].totalCuentasCents - serie[3].deudaTotalCents);
  // Rangos
  assert.deepEqual(C.rangoSerie(d, 'anio', '2026-06-15', '2026-12-16'),
    ['2026-01-01', '2026-12-31']);
  assert.deepEqual(C.rangoSerie(d, '12meses', '2026-12-16', '2026-12-16'),
    ['2026-01-01', '2026-12-31']);
  const todo = C.rangoSerie(d, 'todo', '2026-12-16', '2026-12-16');
  assert.equal(todo[0], '2026-11-01');
  assert.equal(todo[1], '2027-12-31'); // hasta la última cuota
});

test('día hábil: cuota de fin de semana se cobra el viernes anterior, nominal intacta', () => {
  // 31 ene 2027 es domingo; 28 feb 2027 domingo; 31 may 2027 lunes.
  assert.equal(C.esFinDeSemana('2027-01-31'), true);
  assert.equal(C.anteriorDiaHabil('2027-01-30'), '2027-01-29'); // sáb -> vie
  assert.equal(C.anteriorDiaHabil('2027-01-31'), '2027-01-29'); // dom -> vie
  assert.equal(C.anteriorDiaHabil('2027-02-01'), '2027-02-01');
  // Como en el Excel de Joan: vencimiento sáb 2026-10-31, cargo vie 2026-10-30.
  assert.equal(C.fechaCargoCuota('2026-10-31', true), '2026-10-30');
  assert.equal(C.fechaCargoCuota('2026-10-31', false), '2026-10-31');
  const p = { id: 'p1', nombre: 'X', cuotaCents: 10000, diaPago: 31, cuentaCargoId: 'c1', diaHabil: true };
  const tabla = C.tablaAmortizacion(p, 40000, '2027-01-31');
  assert.deepEqual(tabla.cuotas.map(f => f.fechaNominal),
    ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.deepEqual(tabla.cuotas.map(f => f.fecha),
    ['2027-01-29', '2027-02-26', '2027-03-31', '2027-04-30']);
  assert.equal(tabla.fechaFinNominal, '2027-04-30');
  // Sin día hábil, cargo = nominal (comportamiento anterior).
  const sin = C.tablaAmortizacion({ ...p, diaHabil: false }, 40000, '2027-01-31');
  assert.deepEqual(sin.cuotas.map(f => f.fecha), sin.cuotas.map(f => f.fechaNominal));
  // Los intereses siguen el mes nominal, no el día de cargo.
  const conTin = C.tablaAmortizacion({ ...p, tinAnual: 12, cuotaCents: 20000 }, 240000, '2027-01-31');
  assert.equal(conTin.cuotas[0].interesesCents, 2400);
  assert.equal(conTin.cuotas[0].fecha, '2027-01-29');
  assert.equal(conTin.cuotas[0].fechaNominal, '2027-01-31');
});

test('día hábil: regenerar respeta cuota movida a mano y no duplica su mes', () => {
  const d = datosBase();
  const p = {
    id: 'p1', nombre: 'X', capitalPendienteCents: 40000, cuotaCents: 10000,
    diaPago: 31, primeraCuotaFecha: '2027-01-31', cuentaCargoId: 'c1', diaHabil: true
  };
  d.prestamos.push(p);
  assert.equal(C.regenerarCuotas(d, 'p1'), 4);
  let cuotas = C.cuotasDePrestamo(d, 'p1');
  assert.equal(cuotas[0].fecha, '2027-01-29');       // cargo viernes anterior
  assert.equal(cuotas[0].fechaNominal, '2027-01-31');
  // Joan mueve esa cuota a mano a otro día (p. ej. se la cobraron el miércoles).
  const movida = cuotas[0];
  C.moverMovimiento(d, movida.id, '2027-01-27', 0);
  movida.editada = true;
  assert.equal(C.regenerarCuotas(d, 'p1'), 3); // regenera el resto, sin duplicar enero
  cuotas = C.cuotasDePrestamo(d, 'p1');
  assert.equal(cuotas.length, 4);
  assert.ok(cuotas.some(c => c.id === movida.id && c.fecha === '2027-01-27'));
  assert.equal(cuotas.filter(c => (c.fechaNominal || c.fecha) === '2027-01-31').length, 1);
  assert.equal(cuotas.reduce((s, c) => s + c.importeCents, 0), 40000);
  assert.deepEqual(C.validarDatos(d), []);
});

test('campos nuevos del préstamo y cuotas anteriores importadas', () => {
  const d = datosBase();
  const p = {
    id: 'p1', nombre: 'Banco', capitalInicialCents: 600000,
    capitalPendienteCents: 349516, cuotaCents: 9265, diaPago: 31,
    primeraCuotaFecha: '2026-12-31', cuentaCargoId: 'c1',
    tinAnual: 10.5, tipoInteres: 'fijo', referencia: 'REF-1', diaHabil: true
  };
  d.prestamos.push(p);
  // Cuota pagada anterior a la primera prevista: baja la cuenta, no la deuda.
  d.movimientos.push(mov({
    tipo: 'prestamo', prestamoId: 'p1', estado: 'pagado', anterior: true, editada: true,
    fecha: '2026-11-30', fechaNominal: '2026-11-30',
    importeCents: 9265, capitalCents: 6153, interesesCents: 3112
  }));
  assert.equal(C.regenerarCuotas(d, 'p1'), 46);
  const cuotas = C.cuotasDePrestamo(d, 'p1');
  assert.equal(cuotas.length, 47); // 1 anterior + 46 previstas
  const dic = cuotas.find(c => c.fechaNominal === '2026-12-31');
  assert.equal(dic.interesesCents, 3058);
  assert.equal(dic.capitalCents, 6207);
  assert.equal(cuotas[cuotas.length - 1].fechaNominal, '2030-09-30');
  // Deuda de hoy = pendiente tras las anteriores; cuenta sí bajó en noviembre.
  assert.equal(C.deudaPrestamo(d, p, '2026-12-17'), 349516);
  assert.equal(C.calcSaldos(d, '2026-12-17').c1, 100000 - 9265);
  const ficha = C.amortizacionPrestamo(d, p, '2026-12-17');
  assert.equal(ficha.capitalInicialCents, 600000);
  assert.equal(ficha.pagadoCapitalCents, 600000 - 349516);
  assert.equal(ficha.numPagadas, 1);
  assert.equal(ficha.numPendientes, 46);
  assert.equal(ficha.filas[0].pendienteTrasCents, 349516);
  assert.equal(ficha.filas[ficha.filas.length - 1].pendienteTrasCents, 0);
  assert.equal(ficha.fechaFinNominal, '2030-09-30');
  const resumen = C.resumenPrestamos(d, '2026-12-17');
  assert.equal(resumen.concedidoCents, 600000);
  assert.equal(resumen.pendienteCents, 349516);
  assert.equal(resumen.amortizadoCents, 600000 - 349516);
  assert.deepEqual(C.validarDatos(d), []);
  // Validación de campos nuevos rotos.
  const mal = datosBase();
  mal.prestamos.push({ ...p, id: 'p2', tipoInteres: 'raro', capitalInicialCents: -1 });
  assert.ok(C.validarDatos(mal).length >= 2);
});

test('préstamo entero desde el principio: cuotas anteriores a la fecha de corte no alteran saldos', () => {
  const d = datosBase();
  d.cuentas[0].fechaCorte = '2026-06-01'; // saldo inicial a 1 de junio
  const p = {
    id: 'p1', nombre: 'Banco', capitalInicialCents: 600000,
    capitalPendienteCents: 349516, cuotaCents: 9265, diaPago: 31,
    primeraCuotaFecha: '2026-12-31', cuentaCargoId: 'c1',
    tinAnual: 10.5, tipoInteres: 'fijo', diaHabil: true
  };
  d.prestamos.push(p);
  d.movimientos.push(mov({
    tipo: 'prestamo', prestamoId: 'p1', estado: 'pagado', anterior: true,
    fecha: '2026-05-29', fechaNominal: '2026-05-31',
    importeCents: 9265, capitalCents: 6000, interesesCents: 3265
  }));
  d.movimientos.push(mov({
    tipo: 'prestamo', prestamoId: 'p1', estado: 'pagado', anterior: true, editada: true,
    fecha: '2026-11-30', fechaNominal: '2026-11-30',
    importeCents: 9265, capitalCents: 6153, interesesCents: 3112
  }));
  assert.equal(C.regenerarCuotas(d, 'p1'), 46);
  assert.equal(C.calcSaldos(d, '2026-12-17').c1, 100000 - 9265);
  assert.equal(C.calcSaldos(d, '2026-12-31', { incluirPrevistos: true }).c1,
    100000 - 9265 - 9265);
  assert.equal(C.deudaPrestamo(d, p, '2026-04-30'), 349516 + 6000 + 6153);
  assert.equal(C.deudaPrestamo(d, p, '2026-05-31'), 349516 + 6153);
  assert.equal(C.deudaPrestamo(d, p, '2026-12-17'), 349516);
  const ficha = C.amortizacionPrestamo(d, p, '2026-12-17');
  assert.equal(ficha.numPagadas, 2);
  assert.equal(ficha.numPendientes, 46);
  assert.equal(ficha.filas[0].pendienteTrasCents, 349516 + 6153);
  assert.equal(ficha.filas[1].pendienteTrasCents, 349516);
  assert.equal(ficha.filas[ficha.filas.length - 1].pendienteTrasCents, 0);
  assert.deepEqual(C.validarDatos(d), []);
});

test('movimientos y totales por cuenta (con traspasos y cuotas)', () => {
  const d = datosBase();
  d.prestamos.push({ id: 'p1', nombre: 'X', capitalPendienteCents: 10000, cuotaCents: 5000, diaPago: 5, primeraCuotaFecha: '2026-12-05', cuentaCargoId: 'c1' });
  d.movimientos.push(
    mov({ fecha: '2026-12-01', tipo: 'ingreso', importeCents: 100000 }),
    mov({ fecha: '2026-12-02', importeCents: 20000 }),
    mov({ fecha: '2026-12-03', tipo: 'traspaso', cuentaId: 'c1', cuentaDestinoId: 'c2', importeCents: 30000 }),
    mov({ fecha: '2026-12-04', tipo: 'traspaso', cuentaId: 'c2', cuentaDestinoId: 'c1', importeCents: 5000 }),
    mov({ fecha: '2026-12-05', tipo: 'prestamo', prestamoId: 'p1', estado: 'previsto', importeCents: 5000 }),
    mov({ fecha: '2026-11-20', importeCents: 9999 }) // fuera de periodo
  );
  assert.equal(C.movimientosCuenta(d, 'c1', '2026-12-01', '2026-12-31').length, 5);
  assert.equal(C.movimientosCuenta(d, 'c2', '2026-12-01', '2026-12-31').length, 2);
  const t = C.totalesCuentaPeriodo(d, 'c1', '2026-12-01', '2026-12-31');
  assert.equal(t.ingresosCents, 100000);
  assert.equal(t.gastosCents, 20000);
  assert.equal(t.cuotasPrevistasCents, 5000);
  assert.equal(t.traspasosSalidaCents, 30000);
  assert.equal(t.traspasosEntradaCents, 5000);
  assert.equal(t.balanceCents, 100000 - 20000 - 30000 + 5000 - 5000);
});
