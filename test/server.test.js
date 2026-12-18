'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cashcalendar-test-'));
const dataFile = path.join(dir, 'data.json');
fs.writeFileSync(dataFile, JSON.stringify({ version: 2, cuentas: [], prestamos: [], movimientos: [] }));
process.env.DATA_FILE = dataFile;
process.env.BACKUP_DIR = path.join(dir, 'backups');

const { guardarDatos } = require('../server.js');

const datos = {
  version: 2,
  cuentas: [{ id: 'c1', nombre: 'Cuenta', saldoInicialCents: 0 }],
  prestamos: [],
  movimientos: []
};

test('guardarDatos escribe y crea copia de seguridad', () => {
  guardarDatos(datos);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(dataFile, 'utf8')), datos);
  const copias = fs.readdirSync(path.join(dir, 'backups'));
  assert.strictEqual(copias.length, 1);
});

test('guardarDatos funciona si rename falla (bind mount de fichero, EBUSY)', () => {
  const renameOriginal = fs.renameSync;
  fs.renameSync = () => {
    const err = new Error('EBUSY: resource busy or locked');
    err.code = 'EBUSY';
    throw err;
  };
  try {
    const otros = { ...datos, cuentas: [{ id: 'c2', nombre: 'Otra', saldoInicialCents: 100 }] };
    guardarDatos(otros);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(dataFile, 'utf8')), otros);
    assert.ok(!fs.existsSync(dataFile + '.tmp'), 'el temporal se limpia');
  } finally {
    fs.renameSync = renameOriginal;
  }
});
