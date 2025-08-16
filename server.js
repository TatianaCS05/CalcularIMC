const express = require('express');
const { Pool } = require('pg');
const path = require('path');

// ===== Config DB =====
const pool = new Pool({
  host: 'localhost',
  port: 5432,
  database: 'imc',
  user: 'postgres',
  password: '123'
});

// Probar conexión al iniciar
(async () => {
  try {
    const client = await pool.connect();
    console.log('✅ Conexión a PostgreSQL exitosa');
    client.release();
  } catch (err) {
    console.error('❌ Error al conectar a PostgreSQL:', err.message);
  }
})();

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Logger simple para ver qué llega
app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  if (req.method !== 'GET') console.log('Body:', req.body);
  next();
});

// ===== Healthcheck =====
app.get('/api/health', async (_req, res) => {
  try {
    const r = await pool.query('SELECT 1 as ok');
    res.json({ db: 'ok', result: r.rows[0].ok });
  } catch (err) {
    console.error('Health DB error:', err);
    res.status(500).json({ db: 'down', error: err.message });
  }
});

// ===== Util: mapear errores de PG para mensajes más claros =====
function pgErrorMessage(err) {
  switch (err.code) {
    case '22P02': return 'Formato numérico inválido (revisa peso/altura/edad).';
    case '23502': return 'Falta un dato obligatorio.'; // not_null_violation
    case '23514': return 'Violación de restricción CHECK (revisa rangos).';
    case '23505': return 'Ya existe un registro con esa clave.'; // unique_violation si lo tuvieras
    default: return err.message;
  }
}

// ===== Crear paciente =====
app.post('/api/pacientes', async (req, res) => {
  try {
    let { cedula, nombre, apellido, edad, peso, altura, genero } = req.body;

    // --- Validaciones rápidas del body ---
    const errs = [];
    if (!cedula) errs.push('cedula es requerida');
    if (!nombre) errs.push('nombre es requerido');
    if (!apellido) errs.push('apellido es requerido');

    edad = Number(edad);
    peso = Number(peso);
    altura = Number(altura);

    if (!Number.isFinite(edad) || edad <= 0) errs.push('edad inválida (> 0)');
    if (!Number.isFinite(peso) || peso <= 0) errs.push('peso inválido (> 0)');

    // Soporte: si la altura viene en centímetros, conviértela
    if (Number.isFinite(altura) && altura > 3 && altura < 300) {
      console.warn('⚠️ Altura parece estar en centímetros. Convirtiendo a metros.');
      altura = altura / 100; // 155 -> 1.55
    }
    if (!Number.isFinite(altura) || altura <= 0 || altura > 2.8) errs.push('altura inválida (en metros, ej. 1.65)');

    if (!['M','F','O'].includes(String(genero || '').toUpperCase())) errs.push('genero inválido (M/F/O)');

    if (errs.length) return res.status(400).json({ error: 'Datos inválidos', detalles: errs });

    genero = String(genero).toUpperCase();

    // INSERT + devolver la fila insertada (el trigger calculará imc/categoria)
    const q = `
      INSERT INTO pacientes(cedula, nombre, apellido, edad, peso, altura, genero)
      VALUES($1,$2,$3,$4,$5,$6,$7)
      RETURNING *; -- Como el trigger es BEFORE INSERT, ya viene imc y categoria
    `;
    const params = [cedula, nombre, apellido, edad, peso, altura, genero];
    const { rows } = await pool.query(q, params);

    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('Error al guardar paciente:', err);
    res.status(500).json({ error: pgErrorMessage(err), code: err.code, detalle: err.detail || null });
  }
});

// ===== Listar pacientes =====
app.get('/api/pacientes', async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM pacientes ORDER BY id DESC');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener pacientes' });
  }
});

// ===== Manejador de errores no atrapados =====
process.on('unhandledRejection', (reason) => {
  console.error('🔴 UnhandledRejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('🔴 UncaughtException:', err);
});

// ===== Server =====
const PORT = 3000;
app.listen(PORT, () => {
  console.log(`🚀 Servidor en http://localhost:${PORT}`);
});