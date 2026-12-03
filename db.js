require('dotenv').config();
const mysql = require('mysql2/promise');

const usarSSL = String(process.env.DB_SSL || '').toLowerCase() === 'true';

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'gestao_agua',
  ssl: usarSSL ? { minVersion: 'TLSv1.2' } : undefined,
  allowPublicKeyRetrieval: !usarSSL && ['localhost', '127.0.0.1'].includes((process.env.DB_HOST || 'localhost').toLowerCase()),
  connectTimeout: 8000,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  dateStrings: true,
  timezone: 'local'
});

module.exports = pool;
