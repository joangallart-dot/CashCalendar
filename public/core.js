/*
 * CashCalendar — lógica pura (sin DOM, sin red).
 * Funciona en el navegador (window.CashCalendarCore) y en Node (require).
 *
 * Modelo:
 *  - Importes siempre en céntimos enteros (importeCents, positivo).
 *  - Una sola lista de movimientos; saldos, totales, deuda y patrimonio
 *    se calculan siempre desde esa lista, nunca se guardan.
 *  - Tipos: ingreso | gasto | traspaso | prestamo.
 *    · traspaso: UN movimiento con cuentaId (origen) y cuentaDestinoId.
 *      No cuenta como ingreso ni gasto.
 *    · prestamo: cuota con prestamoId y estado 'previsto' | 'pagado'.
 *      Prevista: se ve en el calendario y entra en deuda/previsión, pero
 *      NO baja el saldo de hoy. Pagada: baja la cuenta de cargo y la deuda.
 *      `historica: true` = cuota migrada de v1 ya pagada cuyo efecto ya
 *      estaba reflejado (no vuelve a bajar cuenta ni deuda).
 *  - Préstamo: capitalPendienteCents es el capital a repartir en cuotas
 *    desde primeraCuotaFecha. La deuda de hoy se calcula restando las
 *    cuotas pagadas (no históricas).
 *  - Campos extra del préstamo: capitalInicialCents (concedido, opcional),
 *    tipoInteres 'fijo'|'variable', referencia (texto libre, solo en los
 *    datos privados) y diaHabil: si la cuota nominal cae en fin de semana
 *    se cobra el último día hábil anterior (viernes). El movimiento guarda
 *    `fecha` = fecha de cargo y `fechaNominal` = vencimiento nominal;
 *    intereses y amortización siguen el calendario nominal mensual.
 *  - Cuotas `anterior: true`: pagadas antes de primeraCuotaFecha (p. ej.
 *    importadas de un Excel, incluso desde la primera cuota del préstamo).
 *    Bajan la cuenta de cargo si caen tras su fecha de corte, pero no la
 *    deuda de hoy, porque capitalPendienteCents ya es el pendiente tras
 *    ellas. Las anteriores a la fecha de corte de la cuenta no alteran
 *    ningún saldo (ya están reflejadas en el saldo inicial) y solo cuentan
 *    para la ficha, la tabla y el progreso del préstamo.
 *  - TIN opcional (tinAnual, % anual): si es > 0 la amortización es
 *    francesa y cada cuota guarda importeCents (lo que sale de la cuenta),
 *    capitalCents e interesesCents; la deuda baja solo por el capital.
 *    Sin TIN (o datos antiguos sin capitalCents) toda la cuota es capital.
 */
(function (global) {
  'use strict';

  // ---------- fechas (strings YYYY-MM-DD, sin zonas horarias) ----------
  function pad(n) { return String(n).padStart(2, '0'); }
  function fechaStr(y, m, d) { return y + '-' + pad(m + 1) + '-' + pad(d); }
  function hoyStr(ahora) {
    var d = ahora || new Date();
    return fechaStr(d.getFullYear(), d.getMonth(), d.getDate());
  }
  function parseFecha(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    return { y: +m[1], m: +m[2] - 1, d: +m[3] };
  }
  function esFechaValida(s) {
    var p = parseFecha(s);
    if (!p || p.m < 0 || p.m > 11 || p.d < 1) return false;
    return p.d <= diasEnMes(p.y, p.m);
  }
  function diasEnMes(y, m) { return new Date(y, m + 1, 0).getDate(); }
  function sumarDias(s, n) {
    var p = parseFecha(s);
    var d = new Date(p.y, p.m, p.d + n);
    return fechaStr(d.getFullYear(), d.getMonth(), d.getDate());
  }
  // Suma meses manteniendo el día de pago, recortado en meses cortos:
  // 31 ene -> 28/29 feb -> 31 mar (no se arrastra el recorte).
  function sumarMeses(s, n, diaPago) {
    var p = parseFecha(s);
    var total = p.y * 12 + p.m + n;
    var y = Math.floor(total / 12), m = total % 12;
    var dia = Math.min(diaPago || p.d, diasEnMes(y, m));
    return fechaStr(y, m, dia);
  }
  function inicioMes(s) { var p = parseFecha(s); return fechaStr(p.y, p.m, 1); }
  function finMes(s) { var p = parseFecha(s); return fechaStr(p.y, p.m, diasEnMes(p.y, p.m)); }
  function diaSemana(s) { var p = parseFecha(s); return new Date(p.y, p.m, p.d).getDay(); } // 0 dom, 6 sáb
  function esFinDeSemana(s) { var d = diaSemana(s); return d === 0 || d === 6; }
  function anteriorDiaHabil(s) {
    var d = diaSemana(s);
    if (d === 6) return sumarDias(s, -1); // sábado -> viernes
    if (d === 0) return sumarDias(s, -2); // domingo -> viernes
    return s;
  }
  // Fecha real de cargo de una cuota con vencimiento nominal `fechaNominal`:
  // el banco cobra el último día hábil del mes, no el lunes siguiente.
  function fechaCargoCuota(fechaNominal, diaHabil) {
    return diaHabil ? anteriorDiaHabil(fechaNominal) : fechaNominal;
  }
  function inicioSemana(s) { // lunes
    var p = parseFecha(s);
    var dow = new Date(p.y, p.m, p.d).getDay(); // 0 dom
    var offset = dow === 0 ? 6 : dow - 1;
    return sumarDias(s, -offset);
  }

  // ---------- dinero ----------
  function eurosACents(euros) { return Math.round((parseFloat(euros) || 0) * 100); }
  function centsAEuros(cents) { return (cents || 0) / 100; }
  function formatoEur(cents) {
    return centsAEuros(cents).toLocaleString('es-ES', {
      minimumFractionDigits: 2, maximumFractionDigits: 2
    }) + ' €';
  }

  function uid(prefijo) {
    return prefijo + '_' + Date.now().toString(36) + '_' +
      Math.random().toString(36).slice(2, 9);
  }
  function normalizarConcepto(s) {
    return String(s || '').trim().toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');
  }

  function ordenarMovimientos(movs) {
    return movs.slice().sort(function (a, b) {
      if (a.fecha !== b.fecha) return a.fecha < b.fecha ? -1 : 1;
      return (a.orden || 0) - (b.orden || 0);
    });
  }
  function movimientosDeDia(data, fecha) {
    return ordenarMovimientos(data.movimientos.filter(function (m) { return m.fecha === fecha; }));
  }
  // Reasigna orden 0..n-1 en un día según el array de ids dado.
  function aplicarOrdenDia(data, fecha, idsEnOrden) {
    var porId = {};
    data.movimientos.forEach(function (m) { porId[m.id] = m; });
    idsEnOrden.forEach(function (id, i) {
      if (porId[id]) { porId[id].fecha = fecha; porId[id].orden = i; }
    });
  }
  // Mueve un movimiento a otra fecha y posición (índice dentro del día destino).
  function moverMovimiento(data, id, nuevaFecha, indiceDestino) {
    var mov = data.movimientos.find(function (m) { return m.id === id; });
    if (!mov) return false;
    var fechaOrigen = mov.fecha;
    var destino = movimientosDeDia(data, nuevaFecha).filter(function (m) { return m.id !== id; });
    var idx = indiceDestino == null ? destino.length
      : Math.max(0, Math.min(indiceDestino, destino.length));
    destino.splice(idx, 0, mov);
    aplicarOrdenDia(data, nuevaFecha, destino.map(function (m) { return m.id; }));
    if (fechaOrigen !== nuevaFecha) {
      var origen = movimientosDeDia(data, fechaOrigen);
      aplicarOrdenDia(data, fechaOrigen, origen.map(function (m) { return m.id; }));
    }
    return true;
  }
  function reordenarEnDia(data, id, direccion) { // direccion: -1 sube, +1 baja
    var mov = data.movimientos.find(function (m) { return m.id === id; });
    if (!mov) return false;
    var dia = movimientosDeDia(data, mov.fecha);
    var i = dia.findIndex(function (m) { return m.id === id; });
    var j = i + direccion;
    if (j < 0 || j >= dia.length) return false;
    var tmp = dia[i]; dia[i] = dia[j]; dia[j] = tmp;
    aplicarOrdenDia(data, mov.fecha, dia.map(function (m) { return m.id; }));
    return true;
  }

  // ---------- efectos y saldos ----------
  // Efecto de un movimiento sobre una cuenta, en céntimos.
  // opciones: { incluirPrevistos: bool }
  function efectoEnCuenta(mov, cuentaId, opciones) {
    var incluirPrevistos = opciones && opciones.incluirPrevistos;
    var imp = mov.importeCents || 0;
    switch (mov.tipo) {
      case 'ingreso': return mov.cuentaId === cuentaId ? imp : 0;
      case 'gasto': return mov.cuentaId === cuentaId ? -imp : 0;
      case 'traspaso':
        if (mov.cuentaId === cuentaId) return -imp;
        if (mov.cuentaDestinoId === cuentaId) return imp;
        return 0;
      case 'prestamo':
        if (mov.historica) return 0; // ya reflejado en v1
        if (mov.estado === 'previsto' && !incluirPrevistos) return 0;
        return mov.cuentaId === cuentaId ? -imp : 0;
      default: return 0;
    }
  }
  // Saldo de cada cuenta hasta una fecha inclusive.
  // Sin incluirPrevistos = saldo real a esa fecha (las cuotas previstas
  // no bajan). Con incluirPrevistos = previsión (bajan también las previstas
  // y los movimientos futuros hasta la fecha).
  function calcSaldos(data, hastaFecha, opciones) {
    var saldos = {};
    data.cuentas.forEach(function (c) { saldos[c.id] = c.saldoInicialCents || 0; });
    data.movimientos.forEach(function (m) {
      if (hastaFecha && m.fecha > hastaFecha) return;
      data.cuentas.forEach(function (c) {
        // Los movimientos anteriores a la fecha de corte ya están
        // incluidos en el saldo inicial de esa cuenta.
        if (c.fechaCorte && m.fecha < c.fechaCorte) return;
        saldos[c.id] += efectoEnCuenta(m, c.id, opciones);
      });
    });
    return saldos;
  }

  // ---------- préstamos ----------
  function cuotasDePrestamo(data, prestamoId) {
    return ordenarMovimientos(data.movimientos.filter(function (m) {
      return m.tipo === 'prestamo' && m.prestamoId === prestamoId;
    }));
  }
  // Parte de capital de una cuota. Datos antiguos sin capitalCents:
  // toda la cuota amortiza capital (modelo simple sin TIN).
  function capitalCuotaCents(mov) {
    return mov.capitalCents != null ? mov.capitalCents : (mov.importeCents || 0);
  }
  function interesesCuotaCents(mov) {
    return mov.interesesCents != null ? mov.interesesCents
      : Math.max(0, (mov.importeCents || 0) - capitalCuotaCents(mov));
  }
  function deudaPrestamo(data, prestamo, hastaFecha) {
    // capitalPendienteCents es el pendiente a la primera cuota prevista.
    // Antes de esa fecha, la deuda era ese pendiente más el capital de
    // las cuotas anteriores aún no vencidas en `hastaFecha` (así la ficha
    // y las gráficas muestran el préstamo entero desde el principio).
    if (hastaFecha && prestamo.primeraCuotaFecha && hastaFecha < prestamo.primeraCuotaFecha) {
      var deuda = prestamo.capitalPendienteCents || 0;
      cuotasDePrestamo(data, prestamo.id).forEach(function (m) {
        if (m.historica || !m.anterior) return;
        if ((m.fechaNominal || m.fecha) > hastaFecha) deuda += capitalCuotaCents(m);
      });
      return deuda;
    }
    var pagado = 0;
    cuotasDePrestamo(data, prestamo.id).forEach(function (m) {
      if (m.historica || m.anterior) return;
      if (m.estado === 'pagado' && (!hastaFecha || m.fecha <= hastaFecha)) {
        pagado += capitalCuotaCents(m);
      }
    });
    return Math.max(0, (prestamo.capitalPendienteCents || 0) - pagado);
  }
  // Deuda prevista a una fecha: también restan las cuotas previstas hasta ella.
  function deudaPrevistaPrestamo(data, prestamo, hastaFecha) {
    if (prestamo.primeraCuotaFecha && hastaFecha < prestamo.primeraCuotaFecha) {
      return deudaPrestamo(data, prestamo, hastaFecha);
    }
    var restado = 0;
    cuotasDePrestamo(data, prestamo.id).forEach(function (m) {
      if (m.historica || m.anterior) return;
      if (m.fecha <= hastaFecha) restado += capitalCuotaCents(m);
    });
    return Math.max(0, (prestamo.capitalPendienteCents || 0) - restado);
  }
  function proximaCuota(data, prestamoId) {
    var futuras = cuotasDePrestamo(data, prestamoId).filter(function (m) {
      return m.estado === 'previsto' && !m.historica;
    });
    return futuras.length ? futuras[0] : null;
  }
  // Tabla de amortización (sin tocar data): reparte `capitalCents` en
  // cuotas mensuales de `cuotaCents` desde `primeraFecha`, una al mes en
  // `diaPago`, saltando las fechas ocupadas si se pasan. Sin TIN toda la
  // cuota es capital; con TIN (amortización francesa) cada cuota paga
  // primero los intereses del mes sobre el pendiente y el resto capital.
  // La última cuota se ajusta para cerrar a cero exacto.
  // Con prestamo.diaHabil, `fecha` de cada fila es la de cargo (viernes si
  // el vencimiento cae en fin de semana) y `fechaNominal` el vencimiento;
  // intereses y capital se calculan por meses nominales. Las fechas
  // ocupadas se comparan por fecha nominal.
  // Devuelve { ok, error, cuotas: [{numero, fecha, fechaNominal, cuotaCents,
  // capitalCents, interesesCents, pendienteTrasCents}], totalCuotasCents,
  // totalInteresesCents, fechaFin, fechaFinNominal }.
  function tablaAmortizacion(prestamo, capitalCents, primeraFecha, fechasOcupadas) {
    var vacia = { ok: false, error: null, cuotas: [], totalCuotasCents: 0,
      totalInteresesCents: 0, fechaFin: null };
    var cuota = prestamo.cuotaCents || 0;
    if (!(capitalCents > 0) || !(cuota > 0) || !esFechaValida(primeraFecha)) {
      vacia.error = 'datos_incompletos';
      return vacia;
    }
    var tin = parseFloat(prestamo.tinAnual) || 0;
    var tipoMensual = tin > 0 ? tin / 100 / 12 : 0;
    if (tipoMensual > 0 && cuota <= Math.round(capitalCents * tipoMensual)) {
      // La cuota no cubre ni los intereses del primer mes: la deuda
      // nunca bajaría. Se avisa y no se genera calendario infinito.
      vacia.error = 'cuota_insuficiente';
      vacia.interesesPrimerMesCents = Math.round(capitalCents * tipoMensual);
      return vacia;
    }
    var diaPago = prestamo.diaPago || parseFecha(primeraFecha).d;
    var filas = [];
    var pendiente = capitalCents;
    var i = 0;
    while (pendiente > 0) {
      if (filas.length >= 600 || i >= 1200) {
        vacia.error = 'plazo_excesivo';
        return vacia;
      }
      var fechaNominal = sumarMeses(primeraFecha, i, diaPago);
      i++;
      if (fechasOcupadas && fechasOcupadas[fechaNominal]) continue;
      var fecha = fechaCargoCuota(fechaNominal, !!prestamo.diaHabil);
      var intereses = tipoMensual > 0 ? Math.round(pendiente * tipoMensual) : 0;
      var capital, importe;
      if (pendiente + intereses <= cuota) {
        capital = pendiente;
        importe = pendiente + intereses;
      } else {
        importe = cuota;
        capital = cuota - intereses;
      }
      pendiente -= capital;
      filas.push({
        numero: filas.length + 1, fecha: fecha, fechaNominal: fechaNominal,
        cuotaCents: importe,
        capitalCents: capital, interesesCents: intereses,
        pendienteTrasCents: pendiente
      });
    }
    return {
      ok: true, error: null, cuotas: filas,
      totalCuotasCents: filas.reduce(function (s, f) { return s + f.cuotaCents; }, 0),
      totalInteresesCents: filas.reduce(function (s, f) { return s + f.interesesCents; }, 0),
      fechaFin: filas.length ? filas[filas.length - 1].fecha : null,
      fechaFinNominal: filas.length ? filas[filas.length - 1].fechaNominal : null
    };
  }
  // Genera la lista de movimientos-cuota (sin tocar data).
  function generarCuotas(prestamo, capitalCents, primeraFecha) {
    var tabla = tablaAmortizacion(prestamo, capitalCents, primeraFecha);
    if (!tabla.ok) return [];
    return tabla.cuotas.map(function (f) {
      return {
        id: uid('m'), fecha: f.fecha, fechaNominal: f.fechaNominal,
        orden: 999, tipo: 'prestamo',
        concepto: 'Cuota ' + prestamo.nombre, importeCents: f.cuotaCents,
        capitalCents: f.capitalCents, interesesCents: f.interesesCents,
        cuentaId: prestamo.cuentaCargoId || null, prestamoId: prestamo.id,
        estado: 'previsto', generada: true
      };
    });
  }
  // (Re)genera las cuotas previstas de un préstamo conservando las pagadas
  // y las previstas editadas a mano. Devuelve cuántas cuotas nuevas crea.
  // Si la cuota no cubre los intereses no toca nada y devuelve -1.
  function regenerarCuotas(data, prestamoId) {
    var prestamo = data.prestamos.find(function (p) { return p.id === prestamoId; });
    if (!prestamo) return 0;
    var existentes = cuotasDePrestamo(data, prestamoId);
    var conservadas = existentes.filter(function (m) {
      return m.historica || m.estado === 'pagado' || m.editada;
    });
    var cubierto = 0;
    conservadas.forEach(function (m) {
      if (!m.historica && !m.anterior) cubierto += capitalCuotaCents(m);
    });
    var restante = (prestamo.capitalPendienteCents || 0) - cubierto;
    if (restante <= 0 || !prestamo.primeraCuotaFecha) {
      // Nada que generar: se retiran las previstas no conservadas.
      var idsC = {};
      conservadas.forEach(function (m) { idsC[m.id] = true; });
      data.movimientos = data.movimientos.filter(function (m) {
        return !(m.tipo === 'prestamo' && m.prestamoId === prestamoId && !idsC[m.id]);
      });
      if (prestamo.primeraCuotaFecha) prestamo.pendienteConfigurar = false;
      return 0;
    }
    var fechasOcupadas = {};
    conservadas.forEach(function (m) {
      // Una cuota movida a mano se respeta: su mes nominal queda ocupado
      // aunque la fecha de cargo sea otra.
      if (!m.historica && !m.anterior) fechasOcupadas[m.fechaNominal || m.fecha] = true;
    });
    var tabla = tablaAmortizacion(prestamo, restante, prestamo.primeraCuotaFecha, fechasOcupadas);
    if (!tabla.ok) return -1; // sin tocar los datos
    var idsConservadas = {};
    conservadas.forEach(function (m) { idsConservadas[m.id] = true; });
    data.movimientos = data.movimientos.filter(function (m) {
      return !(m.tipo === 'prestamo' && m.prestamoId === prestamoId && !idsConservadas[m.id]);
    });
    tabla.cuotas.forEach(function (f) {
      var cuota = {
        id: uid('m'), fecha: f.fecha, fechaNominal: f.fechaNominal,
        orden: 0, tipo: 'prestamo',
        concepto: 'Cuota ' + prestamo.nombre, importeCents: f.cuotaCents,
        capitalCents: f.capitalCents, interesesCents: f.interesesCents,
        cuentaId: prestamo.cuentaCargoId || null, prestamoId: prestamo.id,
        estado: 'previsto', generada: true
      };
      cuota.orden = movimientosDeDia(data, cuota.fecha).length;
      data.movimientos.push(cuota);
    });
    prestamo.pendienteConfigurar = false;
    return tabla.cuotas.length;
  }
  // Ficha de amortización de un préstamo con sus cuotas reales:
  // filas con pendiente tras cada cuota, progreso y totales.
  function amortizacionPrestamo(data, prestamo, hoy) {
    var cuotas = cuotasDePrestamo(data, prestamo.id);
    var base = prestamo.capitalPendienteCents || 0;
    var capitalAnterior = 0;
    cuotas.forEach(function (m) {
      if (!m.historica && m.anterior) capitalAnterior += capitalCuotaCents(m);
    });
    // Pendiente antes de la primera cuota de la lista: el capital a
    // repartir más lo ya amortizado por las cuotas anteriores importadas.
    var pendiente = base + capitalAnterior;
    var pagadoCapital = 0, totalCuotas = 0, totalIntereses = 0;
    var filas = cuotas.map(function (m, idx) {
      var capital = capitalCuotaCents(m);
      var intereses = interesesCuotaCents(m);
      if (!m.historica) {
        pendiente = Math.max(0, pendiente - capital);
        totalCuotas += m.importeCents || 0;
        totalIntereses += intereses;
        if (m.estado === 'pagado') pagadoCapital += capital;
      }
      return {
        numero: idx + 1, id: m.id, fecha: m.fecha,
        fechaNominal: m.fechaNominal || m.fecha, estado: m.estado,
        historica: !!m.historica, editada: !!m.editada, anterior: !!m.anterior,
        cuotaCents: m.importeCents || 0, capitalCents: capital,
        interesesCents: intereses, pendienteTrasCents: pendiente
      };
    });
    var deudaHoy = deudaPrestamo(data, prestamo, hoy);
    var capitalInicial = prestamo.capitalInicialCents != null
      ? prestamo.capitalInicialCents : base + capitalAnterior;
    var amortizado = prestamo.capitalInicialCents != null
      ? Math.max(0, capitalInicial - deudaHoy) : pagadoCapital;
    var noHistoricas = filas.filter(function (f) { return !f.historica; });
    return {
      filas: filas,
      capitalInicialCents: capitalInicial,
      capitalBaseCents: base,
      pagadoCapitalCents: amortizado,
      deudaHoyCents: deudaHoy,
      progreso: capitalInicial > 0 ? Math.min(1, amortizado / capitalInicial) : 0,
      totalCuotasCents: totalCuotas,
      totalInteresesCents: totalIntereses,
      fechaFin: noHistoricas.length ? noHistoricas[noHistoricas.length - 1].fecha : null,
      fechaFinNominal: noHistoricas.length
        ? noHistoricas[noHistoricas.length - 1].fechaNominal : null,
      proximaCuota: proximaCuota(data, prestamo.id),
      numCuotas: noHistoricas.length,
      numPagadas: noHistoricas.filter(function (f) { return f.estado === 'pagado'; }).length,
      numPendientes: noHistoricas.filter(function (f) { return f.estado === 'previsto'; }).length
    };
  }
  // Resumen de todos los préstamos: concedido, amortizado y pendiente.
  function resumenPrestamos(data, hoy) {
    var concedido = 0, pendiente = 0;
    var detalle = data.prestamos.map(function (p) {
      var ficha = amortizacionPrestamo(data, p, hoy);
      concedido += ficha.capitalInicialCents;
      pendiente += ficha.deudaHoyCents;
      return { prestamo: p, ficha: ficha };
    });
    var amortizado = Math.max(0, concedido - pendiente);
    return {
      detalle: detalle, concedidoCents: concedido,
      amortizadoCents: amortizado, pendienteCents: pendiente,
      progreso: concedido > 0 ? Math.min(1, amortizado / concedido) : 0
    };
  }
  // Al cargar: las cuotas previstas con fecha <= hoy pasan a pagadas,
  // salvo que el usuario las haya marcado a mano como previstas.
  function autoPagarCuotas(data, hoy) {
    var cambiadas = 0;
    data.movimientos.forEach(function (m) {
      if (m.tipo === 'prestamo' && m.estado === 'previsto' &&
          !m.manualPrevista && m.fecha <= hoy) {
        m.estado = 'pagado';
        cambiadas++;
      }
    });
    return cambiadas;
  }
  function marcarCuota(data, id, estado) {
    var mov = data.movimientos.find(function (m) { return m.id === id; });
    if (!mov || mov.tipo !== 'prestamo') return false;
    mov.estado = estado;
    mov.manualPrevista = estado === 'previsto';
    return true;
  }

  // ---------- movimientos por cuenta ----------
  function movimientoAfectaCuenta(mov, cuentaId) {
    return mov.cuentaId === cuentaId || mov.cuentaDestinoId === cuentaId;
  }
  function movimientosCuenta(data, cuentaId, desde, hasta) {
    return ordenarMovimientos(data.movimientos.filter(function (m) {
      return movimientoAfectaCuenta(m, cuentaId)
        && (!desde || m.fecha >= desde) && (!hasta || m.fecha <= hasta);
    }));
  }
  // Totales de una cuenta en un periodo: ingresos y gastos propios, cuotas
  // de préstamo cargadas y traspasos que entran/salen. `balanceCents` es
  // el efecto neto sobre la cuenta (incluye cuotas previstas).
  function totalesCuentaPeriodo(data, cuentaId, desde, hasta) {
    var t = {
      ingresosCents: 0, gastosCents: 0, cuotasCents: 0,
      cuotasPagadasCents: 0, cuotasPrevistasCents: 0,
      traspasosEntradaCents: 0, traspasosSalidaCents: 0,
      balanceCents: 0, numMovimientos: 0
    };
    movimientosCuenta(data, cuentaId, desde, hasta).forEach(function (m) {
      t.numMovimientos++;
      var imp = m.importeCents || 0;
      if (m.tipo === 'ingreso') t.ingresosCents += imp;
      else if (m.tipo === 'gasto') t.gastosCents += imp;
      else if (m.tipo === 'prestamo') {
        t.cuotasCents += imp;
        if (m.estado === 'pagado') t.cuotasPagadasCents += imp;
        else t.cuotasPrevistasCents += imp;
      } else if (m.tipo === 'traspaso') {
        if (m.cuentaDestinoId === cuentaId) t.traspasosEntradaCents += imp;
        else t.traspasosSalidaCents += imp;
      }
      t.balanceCents += efectoEnCuenta(m, cuentaId, { incluirPrevistos: true });
    });
    return t;
  }

  // ---------- totales ----------
  // Totales de un periodo [desde, hasta]. El traspaso no cuenta.
  // Las cuotas cuentan aparte (cuotasCents, previstas y pagadas) y
  // restan en el balance.
  function totalesPeriodo(data, desde, hasta) {
    var t = {
      ingresosCents: 0, gastosCents: 0,
      cuotasCents: 0, cuotasPagadasCents: 0, cuotasPrevistasCents: 0,
      balanceCents: 0, numMovimientos: 0
    };
    data.movimientos.forEach(function (m) {
      if (m.fecha < desde || m.fecha > hasta) return;
      t.numMovimientos++;
      var imp = m.importeCents || 0;
      if (m.tipo === 'ingreso') t.ingresosCents += imp;
      else if (m.tipo === 'gasto') t.gastosCents += imp;
      else if (m.tipo === 'prestamo') {
        t.cuotasCents += imp;
        if (m.estado === 'pagado') t.cuotasPagadasCents += imp;
        else t.cuotasPrevistasCents += imp;
      }
    });
    t.balanceCents = t.ingresosCents - t.gastosCents - t.cuotasCents;
    return t;
  }
  function totalDiaCents(data, fecha) {
    return totalesPeriodo(data, fecha, fecha).balanceCents;
  }
  function totalesMes(data, cualquierFechaDelMes) {
    return totalesPeriodo(data, inicioMes(cualquierFechaDelMes), finMes(cualquierFechaDelMes));
  }
  function totalesAnio(data, anio) {
    var meses = [];
    for (var m = 0; m < 12; m++) meses.push(totalesMes(data, fechaStr(anio, m, 1)));
    return meses;
  }

  // Resumen para la barra lateral.
  function resumen(data, hoy, fechaFinPrevision) {
    var finPrev = fechaFinPrevision || finMes(hoy);
    var saldosHoy = calcSaldos(data, hoy, { incluirPrevistos: false });
    var saldosPrev = calcSaldos(data, finPrev, { incluirPrevistos: true });
    var deudaHoy = 0, deudaPrev = 0;
    var prestamos = data.prestamos.map(function (p) {
      var deuda = deudaPrestamo(data, p, hoy);
      var deudaP = deudaPrevistaPrestamo(data, p, finPrev);
      deudaHoy += deuda; deudaPrev += deudaP;
      return {
        prestamo: p, deudaCents: deuda, deudaPrevistaCents: deudaP,
        proximaCuota: proximaCuota(data, p.id)
      };
    });
    function suma(obj) { return Object.values(obj).reduce(function (a, b) { return a + b; }, 0); }
    return {
      saldosHoy: saldosHoy, saldosPrevistos: saldosPrev,
      totalCuentasHoyCents: suma(saldosHoy),
      totalCuentasPrevistoCents: suma(saldosPrev),
      prestamos: prestamos,
      deudaHoyCents: deudaHoy, deudaPrevistaCents: deudaPrev,
      patrimonioHoyCents: suma(saldosHoy) - deudaHoy,
      patrimonioPrevistoCents: suma(saldosPrev) - deudaPrev,
      fechaFinPrevision: finPrev
    };
  }


  // ---------- series mensuales para gráficas ----------
  // Un punto por mes entre los meses de `desde` y `hasta` (inclusive):
  // saldo de cada cuenta a fin de mes, deuda de cada préstamo a fin de
  // mes, patrimonio neto y totales del mes. En meses futuros (fin de mes
  // posterior a hoy) el saldo y la deuda son previstos: incluyen las
  // cuotas previstas y los movimientos futuros de ese mes.
  function serieMensual(data, desde, hasta, hoy) {
    var pDesde = parseFecha(inicioMes(desde));
    var pHasta = parseFecha(inicioMes(hasta));
    var totalMeses = (pHasta.y - pDesde.y) * 12 + (pHasta.m - pDesde.m) + 1;
    if (totalMeses < 1) return [];
    if (totalMeses > 360) totalMeses = 360;
    var serie = [];
    for (var i = 0; i < totalMeses; i++) {
      var primero = sumarMeses(fechaStr(pDesde.y, pDesde.m, 1), i, 1);
      var fin = finMes(primero);
      var esFuturo = fin > hoy;
      var saldos = calcSaldos(data, fin, { incluirPrevistos: esFuturo });
      var totalCuentas = Object.values(saldos).reduce(function (a, b) { return a + b; }, 0);
      var deudas = {}, deudaTotal = 0;
      data.prestamos.forEach(function (prestamo) {
        var deuda = esFuturo
          ? deudaPrevistaPrestamo(data, prestamo, fin)
          : deudaPrestamo(data, prestamo, fin);
        deudas[prestamo.id] = deuda;
        deudaTotal += deuda;
      });
      var tot = totalesMes(data, primero);
      serie.push({
        fecha: fin, mes: primero.slice(0, 7), esFuturo: esFuturo,
        saldos: saldos, totalCuentasCents: totalCuentas,
        deudas: deudas, deudaTotalCents: deudaTotal,
        patrimonioCents: totalCuentas - deudaTotal,
        ingresosCents: tot.ingresosCents, gastosCents: tot.gastosCents,
        cuotasCents: tot.cuotasCents, balanceCents: tot.balanceCents
      });
    }
    return serie;
  }
  // Rango [desde, hasta] (fechas dentro del primer y último mes) según el
  // modo: 'anio' = año de fechaRef, '12meses' = últimos 12 meses hasta el
  // mes de fechaRef, 'todo' = del primer movimiento (o fecha de corte) al
  // último movimiento, incluyendo siempre el mes actual.
  function rangoSerie(data, modo, fechaRef, hoy) {
    var p = parseFecha(fechaRef);
    if (modo === '12meses') {
      return [sumarMeses(inicioMes(fechaRef), -11, 1), finMes(fechaRef)];
    }
    if (modo === 'todo') {
      var fechas = data.movimientos.map(function (m) { return m.fecha; });
      data.cuentas.forEach(function (c) { if (c.fechaCorte) fechas.push(c.fechaCorte); });
      fechas.push(hoy);
      fechas.sort();
      return [inicioMes(fechas[0]), finMes(fechas[fechas.length - 1])];
    }
    return [fechaStr(p.y, 0, 1), fechaStr(p.y, 11, 31)];
  }

  // ---------- conceptos recordados ----------
  function conceptosSugeridos(data) {
    var mapa = {};
    ordenarMovimientos(data.movimientos).forEach(function (m) {
      if (m.tipo === 'prestamo') return;
      var clave = normalizarConcepto(m.concepto);
      if (!clave || clave.indexOf('traspaso') === 0) return;
      if (!mapa[clave]) mapa[clave] = { concepto: m.concepto, veces: 0 };
      mapa[clave].veces++;
      mapa[clave].concepto = m.concepto; // última forma escrita
      mapa[clave].tipo = m.tipo;
      mapa[clave].cuentaId = m.cuentaId;
      mapa[clave].cuentaDestinoId = m.cuentaDestinoId || null;
      mapa[clave].ultimaFecha = m.fecha;
    });
    return Object.values(mapa).sort(function (a, b) { return b.veces - a.veces; });
  }
  function sugerenciaParaConcepto(data, concepto) {
    var clave = normalizarConcepto(concepto);
    var lista = conceptosSugeridos(data);
    for (var i = 0; i < lista.length; i++) {
      if (normalizarConcepto(lista[i].concepto) === clave) return lista[i];
    }
    return null;
  }

  // ---------- validación ----------
  function validarDatos(data) {
    var errores = [];
    if (!data || typeof data !== 'object') return ['Los datos no son un objeto'];
    ['cuentas', 'prestamos', 'movimientos'].forEach(function (k) {
      if (!Array.isArray(data[k])) errores.push('Falta la lista "' + k + '"');
    });
    if (errores.length) return errores;
    var idsCuenta = {}, idsPrestamo = {}, idsMov = {};
    data.cuentas.forEach(function (c) {
      if (!c.id || !c.nombre) errores.push('Cuenta sin id o nombre');
      if (idsCuenta[c.id]) errores.push('Cuenta duplicada: ' + c.id);
      idsCuenta[c.id] = true;
      if (!Number.isInteger(c.saldoInicialCents)) errores.push('Saldo inicial no entero en cuenta ' + c.id);
      if (c.fechaCorte && !esFechaValida(c.fechaCorte)) errores.push('Fecha de corte inválida en cuenta ' + c.id);
    });
    data.prestamos.forEach(function (p) {
      if (!p.id || !p.nombre) errores.push('Préstamo sin id o nombre');
      if (idsPrestamo[p.id]) errores.push('Préstamo duplicado: ' + p.id);
      idsPrestamo[p.id] = true;
      if (!Number.isInteger(p.capitalPendienteCents) || p.capitalPendienteCents < 0) {
        errores.push('Capital pendiente inválido en préstamo ' + p.id);
      }
      if (p.tinAnual != null && !(typeof p.tinAnual === 'number' && p.tinAnual >= 0 && p.tinAnual < 100)) {
        errores.push('TIN inválido en préstamo ' + p.id);
      }
      if (p.capitalInicialCents != null &&
          (!Number.isInteger(p.capitalInicialCents) || p.capitalInicialCents < 0)) {
        errores.push('Capital inicial inválido en préstamo ' + p.id);
      }
      if (p.tipoInteres != null && p.tipoInteres !== 'fijo' && p.tipoInteres !== 'variable') {
        errores.push('Tipo de interés inválido en préstamo ' + p.id);
      }
      if (p.referencia != null && typeof p.referencia !== 'string') {
        errores.push('Referencia inválida en préstamo ' + p.id);
      }
      if (p.diaHabil != null && typeof p.diaHabil !== 'boolean') {
        errores.push('Opción de día hábil inválida en préstamo ' + p.id);
      }
    });
    var tipos = { ingreso: 1, gasto: 1, traspaso: 1, prestamo: 1 };
    data.movimientos.forEach(function (m) {
      if (!m.id) errores.push('Movimiento sin id');
      if (idsMov[m.id]) errores.push('Movimiento duplicado: ' + m.id);
      idsMov[m.id] = true;
      if (!esFechaValida(m.fecha)) errores.push('Fecha inválida en movimiento ' + m.id);
      if (m.fechaNominal != null && !esFechaValida(m.fechaNominal)) {
        errores.push('Fecha nominal inválida en movimiento ' + m.id);
      }
      if (!tipos[m.tipo]) errores.push('Tipo inválido en movimiento ' + m.id);
      if (!Number.isInteger(m.importeCents) || m.importeCents < 0) {
        errores.push('Importe no entero en movimiento ' + m.id);
      }
      if (m.tipo === 'traspaso') {
        if (!idsCuenta[m.cuentaId] || !idsCuenta[m.cuentaDestinoId]) {
          errores.push('Traspaso con cuenta inexistente: ' + m.id);
        }
        if (m.cuentaId === m.cuentaDestinoId) errores.push('Traspaso a la misma cuenta: ' + m.id);
      } else if (m.cuentaId && !idsCuenta[m.cuentaId]) {
        errores.push('Movimiento con cuenta inexistente: ' + m.id);
      }
      if (m.tipo === 'prestamo') {
        if (!idsPrestamo[m.prestamoId]) errores.push('Cuota sin préstamo válido: ' + m.id);
        if (m.estado !== 'previsto' && m.estado !== 'pagado') {
          errores.push('Cuota con estado inválido: ' + m.id);
        }
        ['capitalCents', 'interesesCents'].forEach(function (k) {
          if (m[k] != null && (!Number.isInteger(m[k]) || m[k] < 0)) {
            errores.push('Desglose de cuota inválido: ' + m.id);
          }
        });
        if (m.capitalCents != null && m.interesesCents != null &&
            m.capitalCents + m.interesesCents !== m.importeCents) {
          errores.push('Capital + intereses no suma la cuota: ' + m.id);
        }
      }
    });
    return errores;
  }

  // ---------- migración v1 -> v2 ----------
  // v1: importes en euros con signo, traspaso = dos movimientos con
  // traspasoId, préstamo con capInicial/capPendiente/cuota/diaPago.
  function migrarV1(v1) {
    var data = { version: 2, cuentas: [], prestamos: [], movimientos: [] };
    (v1.cuentas || []).forEach(function (c) {
      data.cuentas.push({
        id: c.id, nombre: c.nombre,
        saldoInicialCents: eurosACents(c.saldoInicial || 0),
        fechaCorte: null, activo: c.activo !== false
      });
    });
    // Deuda v1 de cada préstamo: capInicial + cuotas (negativas).
    var deudaV1 = {};
    (v1.prestamos || []).forEach(function (p) { deudaV1[p.id] = p.capInicial || 0; });
    (v1.movimientos || []).forEach(function (m) {
      if (m.tipo === 'prestamo' && deudaV1[m.prestamoId] !== undefined) {
        deudaV1[m.prestamoId] += m.importe || 0;
      }
    });
    (v1.prestamos || []).forEach(function (p) {
      data.prestamos.push({
        id: p.id, nombre: p.nombre,
        capitalPendienteCents: Math.max(0, eurosACents(deudaV1[p.id] || 0)),
        cuotaCents: p.cuota ? eurosACents(p.cuota) : null,
        diaPago: p.diaPago || null,
        primeraCuotaFecha: null,      // a confirmar por Joan
        cuentaCargoId: null,          // a confirmar por Joan
        pendienteConfigurar: true, tinAnual: null,
        capitalInicialCents: p.capInicial ? eurosACents(p.capInicial) : null,
        tipoInteres: null, referencia: null, diaHabil: true,
        activo: p.activo !== false
      });
    });
    var traspasosVistos = {};
    var ordenPorDia = {};
    function siguienteOrden(fecha) {
      ordenPorDia[fecha] = (ordenPorDia[fecha] || 0);
      return ordenPorDia[fecha]++;
    }
    (v1.movimientos || []).forEach(function (m) {
      if (m.tipo === 'traspaso') {
        if (m.traspasoId && traspasosVistos[m.traspasoId]) return; // ya fusionado
        var pareja = (v1.movimientos || []).filter(function (x) {
          return x.tipo === 'traspaso' && x.traspasoId && x.traspasoId === m.traspasoId;
        });
        var origen = pareja.find(function (x) { return x.importe < 0; });
        var destino = pareja.find(function (x) { return x.importe > 0; });
        if (m.traspasoId) traspasosVistos[m.traspasoId] = true;
        if (origen && destino) {
          data.movimientos.push({
            id: m.traspasoId, fecha: origen.fecha,
            orden: siguienteOrden(origen.fecha), tipo: 'traspaso',
            concepto: 'Traspaso entre cuentas',
            importeCents: eurosACents(Math.abs(origen.importe)),
            cuentaId: origen.cuentaId, cuentaDestinoId: destino.cuentaId
          });
        } else {
          // Pata suelta (descuadre de v1): se conserva como gasto/ingreso
          // para no perder dinero en silencio.
          data.movimientos.push({
            id: m.id, fecha: m.fecha, orden: siguienteOrden(m.fecha),
            tipo: m.importe < 0 ? 'gasto' : 'ingreso',
            concepto: m.concepto || 'Traspaso sin pareja (v1)',
            importeCents: eurosACents(Math.abs(m.importe)),
            cuentaId: m.cuentaId
          });
        }
        return;
      }
      if (m.tipo === 'prestamo') {
        data.movimientos.push({
          id: m.id, fecha: m.fecha, orden: siguienteOrden(m.fecha),
          tipo: 'prestamo', concepto: m.concepto || 'Cuota préstamo',
          importeCents: eurosACents(Math.abs(m.importe)),
          cuentaId: m.cuentaId || null, prestamoId: m.prestamoId,
          estado: 'pagado', historica: true
        });
        return;
      }
      data.movimientos.push({
        id: m.id, fecha: m.fecha, orden: siguienteOrden(m.fecha),
        tipo: m.tipo, concepto: m.concepto || '',
        importeCents: eurosACents(Math.abs(m.importe)),
        cuentaId: m.cuentaId
      });
    });
    return data;
  }
  // Saldos según el cálculo v1 (para comprobar la migración).
  function saldosV1(v1) {
    var saldos = {};
    (v1.cuentas || []).forEach(function (c) { saldos[c.id] = c.saldoInicial || 0; });
    (v1.movimientos || []).forEach(function (m) {
      if (m.tipo === 'prestamo') return;
      if (m.cuentaId && saldos[m.cuentaId] !== undefined) saldos[m.cuentaId] += m.importe || 0;
    });
    Object.keys(saldos).forEach(function (k) { saldos[k] = eurosACents(saldos[k]); });
    return saldos;
  }

  var api = {
    pad: pad, fechaStr: fechaStr, hoyStr: hoyStr, parseFecha: parseFecha,
    esFechaValida: esFechaValida, diasEnMes: diasEnMes, sumarDias: sumarDias,
    sumarMeses: sumarMeses, inicioMes: inicioMes, finMes: finMes,
    diaSemana: diaSemana, esFinDeSemana: esFinDeSemana,
    anteriorDiaHabil: anteriorDiaHabil, fechaCargoCuota: fechaCargoCuota,
    inicioSemana: inicioSemana, eurosACents: eurosACents,
    centsAEuros: centsAEuros, formatoEur: formatoEur, uid: uid,
    normalizarConcepto: normalizarConcepto,
    ordenarMovimientos: ordenarMovimientos, movimientosDeDia: movimientosDeDia,
    moverMovimiento: moverMovimiento, reordenarEnDia: reordenarEnDia,
    efectoEnCuenta: efectoEnCuenta, calcSaldos: calcSaldos,
    cuotasDePrestamo: cuotasDePrestamo, deudaPrestamo: deudaPrestamo,
    deudaPrevistaPrestamo: deudaPrevistaPrestamo, proximaCuota: proximaCuota,
    capitalCuotaCents: capitalCuotaCents, interesesCuotaCents: interesesCuotaCents,
    tablaAmortizacion: tablaAmortizacion, amortizacionPrestamo: amortizacionPrestamo,
    resumenPrestamos: resumenPrestamos,
    movimientoAfectaCuenta: movimientoAfectaCuenta,
    movimientosCuenta: movimientosCuenta, totalesCuentaPeriodo: totalesCuentaPeriodo,
    generarCuotas: generarCuotas, regenerarCuotas: regenerarCuotas,
    serieMensual: serieMensual, rangoSerie: rangoSerie,
    autoPagarCuotas: autoPagarCuotas, marcarCuota: marcarCuota,
    totalesPeriodo: totalesPeriodo, totalDiaCents: totalDiaCents,
    totalesMes: totalesMes, totalesAnio: totalesAnio, resumen: resumen,
    conceptosSugeridos: conceptosSugeridos,
    sugerenciaParaConcepto: sugerenciaParaConcepto,
    validarDatos: validarDatos, migrarV1: migrarV1, saldosV1: saldosV1
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.CashCalendarCore = api;
  global.Numbers98Core = api; // alias del nombre anterior
})(typeof window !== 'undefined' ? window : globalThis);
