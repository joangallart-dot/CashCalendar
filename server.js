'use strict';
/*
 * CashCalendar — servidor Express.
 * - Sirve public/ y la API /api/data (GET/POST).
 * - Guardado atómico: escribe en temporal y renombra; antes copia el
 *   data.json anterior a backups/ (rotación: últimas 20 copias).
 * - Validación básica con la misma lógica pura del navegador (core.js).
 * - Contraseña opcional: si CASHCALENDAR_PASSWORD está definida, basic auth
 *   (usuario cualquiera, esa contraseña) para todo.
 * Variables: PORT (def. 80), DATA_FILE (def. ./data.json),
 *            BACKUP_DIR (def. ./backups), CASHCALENDAR_PASSWORD (también acepta NUMBERS98_PASSWORD, de cuando
 *            el programa se llamaba Numbers98).
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const core = require('./public/core.js');

const app = express();
const PORT = process.env.PORT || 80;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const EXAMPLE_FILE = path.join(__dirname, 'data.example.json');
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(__dirname, 'backups');
const MAX_BACKUPS = 20;

const PASSWORD = process.env.CASHCALENDAR_PASSWORD || process.env.NUMBERS98_PASSWORD;
if (PASSWORD) {
  app.use((req, res, next) => {
    const cabecera = req.headers.authorization || '';
    const [tipo, credenciales] = cabecera.split(' ');
    let ok = false;
    if (tipo === 'Basic' && credenciales) {
      const decodificado = Buffer.from(credenciales, 'base64').toString('utf8');
      const contrasena = decodificado.slice(decodificado.indexOf(':') + 1);
      ok = contrasena === PASSWORD;
    }
    if (!ok) {
      res.set('WWW-Authenticate', 'Basic realm="CashCalendar"');
      return res.status(401).send('Contraseña necesaria');
    }
    next();
  });
}

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

function leerDatos() {
  // Sin data.json todavía: se arranca con los datos de ejemplo y el
  // primer guardado crea el data.json real.
  const fichero = fs.existsSync(DATA_FILE) ? DATA_FILE : EXAMPLE_FILE;
  return JSON.parse(fs.readFileSync(fichero, 'utf8'));
}

function copiaDeSeguridad() {
  if (!fs.existsSync(DATA_FILE)) return;
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const ahora = new Date();
  const marca = ahora.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  fs.copyFileSync(DATA_FILE, path.join(BACKUP_DIR, 'data-' + marca + '.json'));
  const copias = fs.readdirSync(BACKUP_DIR)
    .filter(f => f.startsWith('data-') && f.endsWith('.json'))
    .sort();
  while (copias.length > MAX_BACKUPS) {
    fs.unlinkSync(path.join(BACKUP_DIR, copias.shift()));
  }
}

function guardarDatos(data) {
  copiaDeSeguridad();
  const temporal = DATA_FILE + '.tmp';
  fs.writeFileSync(temporal, JSON.stringify(data, null, 1), 'utf8');
  try {
    fs.renameSync(temporal, DATA_FILE); // atómico en el mismo sistema de ficheros
  } catch (err) {
    // En Docker, data.json suele ser un bind mount de fichero
    // (./data.json:/app/data.json) y renombrar encima falla con EBUSY.
    // En ese caso se escribe el contenido directamente sobre el fichero.
    try {
      fs.copyFileSync(temporal, DATA_FILE);
    } finally {
      try { fs.unlinkSync(temporal); } catch (e) { /* ya no está */ }
    }
  }
}

app.get('/api/health', (req, res) => res.json({ ok: true, app: 'cashcalendar', version: 2 }));

app.get('/api/data', (req, res) => {
  try {
    res.json(leerDatos());
  } catch (err) {
    res.status(500).json({ error: 'No se pudo leer data.json: ' + err.message });
  }
});

app.post('/api/data', (req, res) => {
  const errores = core.validarDatos(req.body);
  if (errores.length) {
    return res.status(400).json({ error: 'Datos no válidos', errores });
  }
  try {
    guardarDatos(req.body);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'No se pudo guardar: ' + err.message });
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log('CashCalendar en puerto ' + PORT + ' (datos: ' + DATA_FILE + ')');
  });
}

module.exports = { app, guardarDatos };
