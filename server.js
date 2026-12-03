require('dotenv').config();
const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const pool = require('./db');
const { simularConsumo, verificarMetasExcedidas } = require('./simulador');

const app = express();
const PORT = Number(process.env.PORT || 3000);

// O Render fica atrás de um proxy HTTPS. Esta configuração permite que o Express
// reconheça o protocolo original e envie cookies de sessão seguros em produção.
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// As sessões ficam no mesmo banco do Aqualyse, em uma tabela separada das tabelas acadêmicas.
const sessionStore = new MySQLStore({
  clearExpired: true,
  checkExpirationInterval: 15 * 60 * 1000,
  expiration: 8 * 60 * 60 * 1000,
  schema: {
    tableName: 'aqualyse_sessions'
  }
}, pool);
const ADMIN = 'Admin_Empresa';
const empresasComSimulacaoEmExecucao = new Set();
let simuladorWorkerTimer = null;
let simuladorWorkerOcupado = false;
const PERFIS = ['Admin_Empresa', 'Gestor', 'Operador'];
const ADDRESS_FIELDS = ['logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep'];

const DATABASE_CONNECTION_CODES = new Set([
  'ECONNREFUSED', 'EACCES', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET',
  'PROTOCOL_CONNECTION_LOST', 'ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR',
  'ER_NO_SUCH_TABLE'
]);

function databaseErrorMessage(error) {
  if (error?.code === 'ER_ACCESS_DENIED_ERROR') {
    return 'O servidor está ativo, mas o MySQL recusou o acesso. Confira DB_USER e DB_PASSWORD no arquivo .env.';
  }
  if (error?.code === 'ER_BAD_DB_ERROR') {
    return 'O banco gestao_agua não existe. Execute gestao_agua.sql no MySQL Workbench.';
  }
  if (error?.code === 'ER_NO_SUCH_TABLE') {
    return 'As tabelas ainda não foram criadas. Execute gestao_agua.sql no MySQL Workbench.';
  }
  return 'O servidor está ativo, mas não conseguiu alcançar o MySQL. Inicie o serviço do MySQL e confira DB_HOST, DB_PORT e as credenciais no arquivo .env.';
}


function currentMonthValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

const HYDROMETER_DESIGNATIONS = new Set('XYZABCDEFGJKWLMNPQRSTU'.split(''));

function normalizeHydrometerSerial(value) {
  return String(value || '').toUpperCase();
}

function validHydrometerSerial(value) {
  const serial = normalizeHydrometerSerial(value);
  if (!/^[A-Z0-9]{12}$/.test(serial)) return false;
  if (!HYDROMETER_DESIGNATIONS.has(serial[0])) return false;
  if (!/^\d{2}$/.test(serial.slice(1, 3))) return false;
  if (!/^[A-HJ-NP-Z]{2}$/.test(serial.slice(3, 5))) return false;
  return /^\d{7}$/.test(serial.slice(5)) && Number(serial.slice(5)) > 0;
}

function normalizarEndereco(body = {}) {
  return ADDRESS_FIELDS.map((field) => {
    const value = String(body[field] || '').trim();
    if (field === 'uf') return value.replace(/[^a-z]/gi, '').toUpperCase().slice(0, 2) || null;
    if (field === 'cep') return value.replace(/\D/g, '').slice(0, 8) || null;
    return value || null;
  });
}

function validarEndereco(body = {}) {
  const obrigatorios = [
    ['logradouro', 'Informe o logradouro.'],
    ['numero', 'Informe o número do endereço.'],
    ['bairro', 'Informe o bairro.'],
    ['cidade', 'Informe a cidade.'],
    ['uf', 'Selecione ou digite o Estado.']
  ];
  for (const [field, message] of obrigatorios) {
    if (!String(body[field] || '').trim()) return message;
  }
  if (!/^[a-z]{2}$/i.test(String(body.uf).trim())) return 'O Estado deve conter somente 2 letras.';
  if (!/^\d{5}-?\d{3}$/.test(String(body.cep || '').trim())) return 'Informe um CEP válido com 8 dígitos.';
  return null;
}

app.use(helmet({ contentSecurityPolicy: { directives: { 'connect-src': ["'self'", 'https://servicodados.ibge.gov.br'] } } }));
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false }));
app.use(session({
  name: 'gestao_agua.sid',
  store: sessionStore,
  secret: process.env.SESSION_SECRET || 'chave-local-apenas-para-desenvolvimento',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 8 * 60 * 60 * 1000
  }
}));

function normalizarEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizarCnpj(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function cnpjValido(value) {
  const cnpj = normalizarCnpj(value);
  if (!/^[A-Z0-9]{14}$/.test(cnpj) || /^([A-Z0-9])\1{13}$/.test(cnpj)) return false;
  const calcularDigito = (base) => {
    let soma = 0;
    let peso = 2;
    for (let i = base.length - 1; i >= 0; i -= 1) {
      soma += (base.charCodeAt(i) - 48) * peso;
      peso = peso === 9 ? 2 : peso + 1;
    }
    const digito = 11 - (soma % 11);
    return digito >= 10 ? 0 : digito;
  };
  const primeiroDigito = calcularDigito(cnpj.slice(0, 12));
  const segundoDigito = calcularDigito(`${cnpj.slice(0, 12)}${primeiroDigito}`);
  return cnpj.endsWith(`${primeiroDigito}${segundoDigito}`);
}

function normalizarTelefone(value) {
  return String(value || '').replace(/\D/g, '');
}

function dataIsoValida(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

async function dataInstalacaoEhFutura(value) {
  const [[row]] = await pool.query("SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS hoje");
  return String(value) > String(row.hoje);
}

function nomePessoaValido(value) {
  const nome = String(value || '').trim().normalize('NFC');
  return /^[\p{L}]+(?: +[\p{L}]+)*$/u.test(nome);
}

function requireAuth(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ erro: 'Faça login para continuar.' });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ erro: 'Faça login para continuar.' });
  }
  if (req.session.user.perfil !== ADMIN) {
    return res.status(403).json({ erro: 'Somente o administrador da empresa pode realizar esta ação.' });
  }
  next();
}

function requireCaseManager(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ erro: 'Faça login para continuar.' });
  }
  if (!['Admin_Empresa', 'Gestor'].includes(req.session.user.perfil)) {
    return res.status(403).json({ erro: 'Somente o Administrador ou o Gestor pode acessar ou realizar esta ação.' });
  }
  next();
}

// Exige a senha do usuário conectado para confirmar alterações sensíveis.
async function requirePasswordConfirmation(req, res, next) {
  const password = String(req.body?.senha_confirmacao || '');
  if (!password) return res.status(400).json({ erro: 'Confirme sua senha para continuar.' });
  try {
    const [rows] = await pool.execute(
      "SELECT senha_hash FROM usuario WHERE id_usuario = ? AND id_empresa = ? AND status = 'Ativo' LIMIT 1",
      [req.session.user.id_usuario, req.session.user.id_empresa]
    );
    if (!rows.length) return res.status(401).json({ erro: 'Não foi possível validar o usuário conectado.' });
    const valid = await bcrypt.compare(password, String(rows[0].senha_hash));
    if (!valid) return res.status(401).json({ erro: 'Senha incorreta. Confira sua senha e tente novamente.' });
    next();
  } catch (error) {
    next(error);
  }
}

function unitScope(req, alias = 'un') {
  let sql = `${alias}.id_empresa = ?`;
  const params = [req.session.user.id_empresa];
  if (req.session.user.perfil !== ADMIN) {
    sql += ` AND EXISTS (
      SELECT 1 FROM usuario_unidade uu
      WHERE uu.id_usuario = ?
        AND uu.id_unidade = ${alias}.id_unidade
    )`;
    params.push(req.session.user.id_usuario);
  }
  return { sql, params };
}

async function ensureSimulatorStateTable() {
  await pool.execute(`CREATE TABLE IF NOT EXISTS estado_simulador (
    id_empresa INT NOT NULL PRIMARY KEY,
    ativo TINYINT(1) NOT NULL DEFAULT 0,
    acelerado TINYINT(1) NOT NULL DEFAULT 0,
    unidades_json TEXT NULL,
    ultimo_sinal DATETIME NULL,
    proxima_execucao DATETIME NULL,
    ultima_execucao DATETIME NULL,
    ultima_mensagem VARCHAR(255) NULL,
    ultimo_resultado TEXT NULL,
    atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_estado_simulador_fila (ativo, proxima_execucao, ultimo_sinal)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

async function processarFilaSimulador() {
  if (simuladorWorkerOcupado) return;
  simuladorWorkerOcupado = true;
  try {
    await pool.execute(`UPDATE estado_simulador
      SET ativo = 0, proxima_execucao = NULL
      WHERE ativo = 1 AND (ultimo_sinal IS NULL OR ultimo_sinal < DATE_SUB(NOW(), INTERVAL 180 SECOND))`);

    const [states] = await pool.execute(`SELECT id_empresa, acelerado, unidades_json
      FROM estado_simulador
      WHERE ativo = 1
        AND ultimo_sinal >= DATE_SUB(NOW(), INTERVAL 180 SECOND)
        AND (proxima_execucao IS NULL OR proxima_execucao <= NOW())
      ORDER BY proxima_execucao ASC LIMIT 20`);

    for (const state of states) {
      const companyId = Number(state.id_empresa);
      if (!Number.isInteger(companyId) || empresasComSimulacaoEmExecucao.has(companyId)) continue;
      empresasComSimulacaoEmExecucao.add(companyId);
      try {
        const acelerado = Number(state.acelerado) === 1;
        const proximaExecucao = new Date(Date.now() + (acelerado ? 1600 : 8000));
        const [lock] = await pool.execute(`UPDATE estado_simulador
          SET proxima_execucao = ?
          WHERE id_empresa = ? AND ativo = 1
            AND (proxima_execucao IS NULL OR proxima_execucao <= NOW())
            AND ultimo_sinal >= DATE_SUB(NOW(), INTERVAL 180 SECOND)`,
        [proximaExecucao, companyId]);
        if (!lock.affectedRows) continue;

        let unitIds = null;
        try {
          const parsedUnits = JSON.parse(String(state.unidades_json || 'null'));
          if (Array.isArray(parsedUnits)) unitIds = [...new Set(parsedUnits.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
        } catch (_) { unitIds = null; }
        if (Array.isArray(unitIds) && !unitIds.length) unitIds = null;

        const rows = await simularConsumo(companyId, { acelerado, unitIds });
        const alertasPico = rows.filter((row) => row.id_alerta).length;
        let alertasMeta = 0;
        if (unitIds) {
          for (const unitId of unitIds) alertasMeta += await verificarMetasExcedidas(companyId, unitId);
        } else {
          alertasMeta = await verificarMetasExcedidas(companyId);
        }
        const alertasGerados = alertasPico + alertasMeta;
        const partesMensagem = [];
        if (alertasMeta) partesMensagem.push(`${alertasMeta} alerta(s) preventivo(s) ou de meta excedida`);
        if (alertasPico) partesMensagem.push(`${alertasPico} alerta(s) de pico de consumo — risco alto`);
        const mensagem = partesMensagem.length
          ? `${partesMensagem.join('. ')}.`
          : (rows.length ? `${rows.length} nova(s) leitura(s) registrada(s).` : 'Nenhum hidrômetro ativo foi encontrado nas unidades selecionadas.');
        const resultado = JSON.stringify({ mensagem, quantidade: rows.length, alertasGerados, alertasMeta });
        await pool.execute(`UPDATE estado_simulador
          SET ultima_execucao = NOW(), ultima_mensagem = ?, ultimo_resultado = ?
          WHERE id_empresa = ?`,
        [mensagem.slice(0, 255), resultado, companyId]);
      } catch (error) {
        console.error(`[Simulador ${companyId}]`, error.message);
      } finally {
        empresasComSimulacaoEmExecucao.delete(companyId);
      }
    }
  } catch (error) {
    console.error('[Simulador] Não foi possível processar a fila:', error.message);
  } finally {
    simuladorWorkerOcupado = false;
  }
}

function iniciarWorkerSimulador() {
  if (simuladorWorkerTimer) return;
  simuladorWorkerTimer = setInterval(() => { processarFilaSimulador(); }, 1000);
  if (typeof simuladorWorkerTimer.unref === 'function') simuladorWorkerTimer.unref();
}

function validarEmpresa(body) {
  const nome = String(body.nome_empresa || '').trim();
  const cnpj = normalizarCnpj(body.cnpj);
  const email = normalizarEmail(body.email_empresa);
  if (!nome) return 'Informe o nome da empresa.';
  const erroEndereco = validarEndereco(body);
  if (erroEndereco) return erroEndereco;
  if (!/^[A-Z0-9]{14}$/.test(cnpj)) return 'O CNPJ deve conter 14 letras ou números.';
  if (!cnpjValido(cnpj)) return 'Os dígitos verificadores do CNPJ não conferem.';
  const telefone = String(body.telefone || '').trim();
  if (!telefone) return 'Informe o telefone da empresa.';
  if (!/^\d{11}$/.test(telefone)) return 'O telefone deve conter DDD e número, com 11 dígitos.';
  if (!email || !email.includes('@')) return 'Informe um e-mail válido para a empresa.';
  return null;
}

function validarUsuario(body) {
  const nome = String(body.nome || '').trim();
  const email = normalizarEmail(body.email);
  const senha = String(body.senha || '');
  const perfil = String(body.perfil || 'Operador');
  if (!nomePessoaValido(nome)) return 'O nome do usuário deve conter somente letras e espaços, sem números ou símbolos.';
  if (!email || !email.includes('@')) return 'Informe um e-mail válido.';
  if (senha.length < 8) return 'A senha deve ter pelo menos 8 caracteres.';
  if (!PERFIS.includes(perfil)) return 'Perfil de usuário inválido.';
  if (!Array.isArray(body.unidades) || body.unidades.length === 0) {
    return 'Associe o usuário a pelo menos uma unidade.';
  }
  return null;
}

// Informa se o banco ainda precisa do cadastro inicial da empresa e de seu primeiro administrador.
app.get('/api/setup/status', async (req, res, next) => {
  try {
    const [[companies]] = await pool.query('SELECT COUNT(*) AS total FROM empresa');
    const [[users]] = await pool.query('SELECT COUNT(*) AS total FROM usuario');
    res.json({ necessario: Number(companies.total) === 0 && Number(users.total) === 0 });
  } catch (error) {
    next(error);
  }
});

// Cadastro público de empresa: cria a empresa e seu primeiro usuário administrador.
// Os demais usuários só podem ser cadastrados por um Admin_Empresa autenticado.
app.post('/api/setup/primeiro-acesso', async (req, res, next) => {
  const erroEmpresa = validarEmpresa(req.body);
  if (erroEmpresa) return res.status(400).json({ erro: erroEmpresa });

  const nome = String(req.body.nome || '').trim().normalize('NFC');
  const email = normalizarEmail(req.body.email);
  const senha = String(req.body.senha || '');
  const nomeEmpresa = String(req.body.nome_empresa || '').trim();
  const enderecoEmpresa = normalizarEndereco(req.body);
  if (!nomePessoaValido(nome)) return res.status(400).json({ erro: 'O nome do primeiro administrador deve conter somente letras e espaços, sem números ou símbolos.' });
  if (!email || !email.includes('@')) return res.status(400).json({ erro: 'Informe um e-mail válido para o administrador.' });
  if (senha.length < 8) return res.status(400).json({ erro: 'A senha deve ter pelo menos 8 caracteres.' });
  if (email === normalizarEmail(req.body.email_empresa)) {
    return res.status(400).json({ erro: 'Use e-mails diferentes para a empresa e para o usuário.' });
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [companyResult] = await connection.execute(
      `INSERT INTO empresa (nome_empresa, cnpj, email_empresa, telefone, logradouro, numero, complemento, bairro, cidade, uf, cep)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        nomeEmpresa,
        normalizarCnpj(req.body.cnpj),
        normalizarEmail(req.body.email_empresa),
        normalizarTelefone(req.body.telefone),
        ...enderecoEmpresa
      ]
    );
    const nomeUnidadePrincipal = nomeEmpresa.length <= 100
      ? nomeEmpresa
      : `${nomeEmpresa.slice(0, 92)} (Matriz)`;
    const [unitResult] = await connection.execute(
      `INSERT INTO unidade (id_empresa, nome_unidade, logradouro, numero, complemento, bairro, cidade, uf, cep, descricao, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Unidade principal cadastrada com a empresa', 'Ativa')`,
      [companyResult.insertId, nomeUnidadePrincipal, ...enderecoEmpresa]
    );
    const passwordHash = await bcrypt.hash(senha, 10);
    const [userResult] = await connection.execute(
      `INSERT INTO usuario (id_empresa, nome, email, senha_hash, perfil, status)
       VALUES (?, ?, ?, ?, 'Admin_Empresa', 'Ativo')`,
      [companyResult.insertId, nome, email, passwordHash]
    );
    await connection.execute(
      'INSERT INTO usuario_unidade (id_usuario, id_unidade) VALUES (?, ?)',
      [userResult.insertId, unitResult.insertId]
    );
    await connection.commit();

    req.session.user = {
      id_usuario: userResult.insertId,
      id_empresa: companyResult.insertId,
      nome,
      email,
      perfil: ADMIN
    };
    res.status(201).json({ usuario: req.session.user, id_unidade_principal: unitResult.insertId });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const email = normalizarEmail(req.body.email);
    const senha = String(req.body.senha || '');
    if (!email || !senha) return res.status(400).json({ erro: 'Informe o e-mail e a senha.' });

    const [rows] = await pool.execute(
      `SELECT u.id_usuario, u.id_empresa, u.nome, u.email, u.senha_hash, u.perfil, u.status AS status_usuario,
              e.status AS status_empresa
       FROM usuario u
       INNER JOIN empresa e ON e.id_empresa = u.id_empresa
       WHERE u.email = ?
       LIMIT 1`,
      [email]
    );

    if (!rows.length) return res.status(401).json({ erro: 'E-mail ou senha inválidos.' });
    const user = rows[0];
    if (user.status_usuario !== 'Ativo') return res.status(403).json({ erro: 'Este usuário não está ativo. Peça ajuda ao administrador da empresa.' });
    if (user.status_empresa !== 'Ativa') return res.status(403).json({ erro: 'A empresa não está ativa no sistema.' });

    let passwordMatches = false;
    try {
      passwordMatches = await bcrypt.compare(senha, String(user.senha_hash));
    } catch (_) {
      passwordMatches = false;
    }
    if (!passwordMatches) return res.status(401).json({ erro: 'E-mail ou senha inválidos.' });

    // Evita reaproveitar o identificador de sessão anterior após autenticação.
    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.user = {
        id_usuario: user.id_usuario,
        id_empresa: user.id_empresa,
        nome: user.nome,
        email: user.email,
        perfil: user.perfil
      };
      req.session.save((saveError) => {
        if (saveError) return next(saveError);
        res.json({ usuario: req.session.user });
      });
    });
  } catch (error) {
    next(error);
  }
});

// Redefinição demonstrativa: o código é validado pelo formato, sem envio real de e-mail.
app.post('/api/auth/password/recovery', async (req, res, next) => {
  const email = normalizarEmail(req.body.email);
  const codigo = String(req.body.codigo || '');
  const senha = String(req.body.senha || '');
  const confirmacao = String(req.body.confirmar_senha || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ erro: 'Informe um e-mail válido para a conta.' });
  if (!/^\d{6}$/.test(codigo)) return res.status(400).json({ erro: 'O código de recuperação deve conter exatamente seis números.' });
  if (senha.length < 8) return res.status(400).json({ erro: 'A nova senha deve ter pelo menos 8 caracteres.' });
  if (senha !== confirmacao) return res.status(400).json({ erro: 'As senhas não correspondem. Confira os dois campos.' });

  try {
    const passwordHash = await bcrypt.hash(senha, 10);
    const [result] = await pool.execute(
      `UPDATE usuario SET senha_hash = ? WHERE email = ? AND status = 'Ativo'`,
      [passwordHash, email]
    );
    if (!result.affectedRows) return res.status(404).json({ erro: 'Não foi possível localizar uma conta ativa com esse e-mail.' });
    res.json({ mensagem: 'Senha alterada com sucesso.' });
  } catch (error) {
    next(error);
  }
});

app.post('/api/auth/logout', requireAuth, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('gestao_agua.sid');
    res.json({ mensagem: 'Você saiu do sistema.' });
  });
});

app.get('/api/auth/me', (req, res) => {
  if (!req.session.user) return res.status(401).json({ erro: 'Não autenticado.' });
  res.json({ usuario: req.session.user });
});

app.get('/api/empresa', requireAdmin, async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT nome_empresa, cnpj, email_empresa, telefone, logradouro, numero, complemento, bairro, cidade, uf, cep, status, data_cadastro
       FROM empresa WHERE id_empresa = ?`,
      [req.session.user.id_empresa]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Empresa não encontrada.' });
    const row = rows[0];
    res.json({ empresa: {
      nome_empresa: row.nome_empresa,
      codigo_mascarado: '••••••',
      cnpj: row.cnpj,
      email_empresa: row.email_empresa,
      telefone: row.telefone,
      ...Object.fromEntries(ADDRESS_FIELDS.map((field) => [field, row[field]])),
      status: row.status,
      data_cadastro: row.data_cadastro
    } });
  } catch (error) {
    next(error);
  }
});

app.post('/api/empresa/revelar', requireAdmin, requirePasswordConfirmation, async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id_empresa, cnpj FROM empresa WHERE id_empresa = ? LIMIT 1',
      [req.session.user.id_empresa]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Empresa não encontrada.' });
    res.json({ codigo: rows[0].id_empresa, cnpj: rows[0].cnpj });
  } catch (error) { next(error); }
});

app.put('/api/empresa', requireAdmin, requirePasswordConfirmation, async (req, res, next) => {
  try {
    const [currentRows] = await pool.execute('SELECT cnpj FROM empresa WHERE id_empresa = ? LIMIT 1', [req.session.user.id_empresa]);
    if (!currentRows.length) return res.status(404).json({ erro: 'Empresa não encontrada.' });
    const body = { ...req.body, cnpj: req.body.cnpj ? req.body.cnpj : currentRows[0].cnpj };
    const erro = validarEmpresa(body);
    if (erro) return res.status(400).json({ erro });
    const endereco = normalizarEndereco(body);
    await pool.execute(
      `UPDATE empresa
       SET nome_empresa = ?, cnpj = ?, email_empresa = ?, telefone = ?, logradouro = ?, numero = ?, complemento = ?, bairro = ?, cidade = ?, uf = ?, cep = ?
       WHERE id_empresa = ?`,
      [
        String(body.nome_empresa).trim(),
        normalizarCnpj(body.cnpj),
        normalizarEmail(body.email_empresa),
        normalizarTelefone(body.telefone),
        ...endereco,
        req.session.user.id_empresa
      ]
    );
    res.json({ mensagem: 'Dados da empresa atualizados.' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/unidades', requireAuth, async (req, res, next) => {
  try {
    let sql;
    let params;
    if (req.session.user.perfil === ADMIN) {
      sql = `SELECT id_unidade, id_empresa, nome_unidade, logradouro, numero, complemento, bairro, cidade, uf, cep, descricao, status, data_cadastro
             FROM unidade WHERE id_empresa = ? ORDER BY nome_unidade`;
      params = [req.session.user.id_empresa];
    } else {
      sql = `SELECT un.id_unidade, un.id_empresa, un.nome_unidade, un.logradouro, un.numero, un.complemento, un.bairro, un.cidade, un.uf, un.cep, un.descricao, un.status, un.data_cadastro
             FROM unidade un
             INNER JOIN usuario_unidade uu ON uu.id_unidade = un.id_unidade
             WHERE un.id_empresa = ? AND uu.id_usuario = ?
             ORDER BY un.nome_unidade`;
      params = [req.session.user.id_empresa, req.session.user.id_usuario];
    }
    const [rows] = await pool.execute(sql, params);
    res.json({ unidades: rows });
  } catch (error) {
    next(error);
  }
});

app.post('/api/unidades', requireAdmin, async (req, res, next) => {
  const nome = String(req.body.nome_unidade || '').trim();
  if (!nome) return res.status(400).json({ erro: 'Informe o nome da unidade.' });
  const erroEndereco = validarEndereco(req.body);
  if (erroEndereco) return res.status(400).json({ erro: erroEndereco });
  try {
    const [result] = await pool.execute(
      `INSERT INTO unidade (id_empresa, nome_unidade, logradouro, numero, complemento, bairro, cidade, uf, cep, descricao, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Ativa')`,
      [
        req.session.user.id_empresa,
        nome,
        ...normalizarEndereco(req.body),
        String(req.body.descricao || '').trim() || null
      ]
    );
    res.status(201).json({ id_unidade: result.insertId, mensagem: 'Unidade cadastrada.' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/usuarios', requireAuth, async (req, res, next) => {
  try {
    if (req.session.user.perfil === 'Gestor') {
      const [rows] = await pool.execute(
        `SELECT u.id_usuario, u.nome, u.perfil, u.status,
                GROUP_CONCAT(DISTINCT un.nome_unidade ORDER BY un.nome_unidade SEPARATOR ', ') AS unidades
         FROM usuario u
         INNER JOIN usuario_unidade target_uu ON target_uu.id_usuario = u.id_usuario
         INNER JOIN unidade un ON un.id_unidade = target_uu.id_unidade
         INNER JOIN usuario_unidade gestor_uu ON gestor_uu.id_unidade = target_uu.id_unidade
         INNER JOIN usuario gestor ON gestor.id_usuario = gestor_uu.id_usuario
         WHERE u.id_empresa = ? AND gestor.id_usuario = ? AND gestor.perfil = 'Gestor'
           AND un.id_empresa = u.id_empresa
         GROUP BY u.id_usuario, u.nome, u.perfil, u.status
         ORDER BY u.nome`,
        [req.session.user.id_empresa, req.session.user.id_usuario]
      );
      return res.json({ usuarios: rows });
    }
    if (req.session.user.perfil !== ADMIN) return res.status(403).json({ erro: 'Somente Administrador ou Gestor pode consultar usuários.' });
    const [rows] = await pool.execute(
      `SELECT u.id_usuario, u.nome, u.email, u.perfil, u.status, u.data_cadastro,
        CASE WHEN u.perfil = 'Admin_Empresa' THEN
          (SELECT GROUP_CONCAT(un2.nome_unidade ORDER BY un2.nome_unidade SEPARATOR ', ')
           FROM unidade un2 WHERE un2.id_empresa = u.id_empresa AND un2.status = 'Ativa')
        ELSE
          (SELECT GROUP_CONCAT(un.nome_unidade ORDER BY un.nome_unidade SEPARATOR ', ')
           FROM usuario_unidade uu
           INNER JOIN unidade un ON un.id_unidade = uu.id_unidade
           WHERE uu.id_usuario = u.id_usuario AND un.id_empresa = u.id_empresa)
        END AS unidades,
        (SELECT GROUP_CONCAT(uu.id_unidade ORDER BY uu.id_unidade SEPARATOR ',')
          FROM usuario_unidade uu WHERE uu.id_usuario = u.id_usuario) AS unidade_ids
       FROM usuario u
       WHERE u.id_empresa = ?
       ORDER BY u.nome`,
      [req.session.user.id_empresa]
    );
    res.json({ usuarios: rows });
  } catch (error) {
    next(error);
  }
});

app.post('/api/usuarios', requireAdmin, async (req, res, next) => {
  const erro = validarUsuario(req.body);
  if (erro) return res.status(400).json({ erro });

  const unitIds = [...new Set(req.body.unidades.map(Number).filter(Number.isInteger))];
  if (!unitIds.length) return res.status(400).json({ erro: 'Selecione pelo menos uma unidade válida.' });

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const placeholders = unitIds.map(() => '?').join(',');
    const [units] = await connection.execute(
      `SELECT id_unidade FROM unidade WHERE id_empresa = ? AND id_unidade IN (${placeholders})`,
      [req.session.user.id_empresa, ...unitIds]
    );
    if (units.length !== unitIds.length) {
      await connection.rollback();
      return res.status(400).json({ erro: 'Uma ou mais unidades selecionadas não pertencem à sua empresa.' });
    }

    const passwordHash = await bcrypt.hash(String(req.body.senha), 10);
    const [result] = await connection.execute(
      `INSERT INTO usuario (id_empresa, nome, email, senha_hash, perfil, status)
       VALUES (?, ?, ?, ?, ?, 'Ativo')`,
      [
        req.session.user.id_empresa,
        String(req.body.nome).trim().normalize('NFC'),
        normalizarEmail(req.body.email),
        passwordHash,
        String(req.body.perfil)
      ]
    );

    for (const unitId of unitIds) {
      await connection.execute(
        'INSERT INTO usuario_unidade (id_usuario, id_unidade) VALUES (?, ?)',
        [result.insertId, unitId]
      );
    }
    await connection.commit();
    res.status(201).json({ mensagem: 'Usuário cadastrado.', id_usuario: result.insertId });
  } catch (error) {
    await connection.rollback();
    next(error);
  } finally {
    connection.release();
  }
});

// Lista hidrômetros somente nas unidades às quais o usuário tem acesso.
app.get('/api/hidrometros', requireAuth, async (req, res, next) => {
  try {
    const scope = unitScope(req, 'un');
    const [rows] = await pool.execute(
      `SELECT h.id_hidrometro, h.id_unidade, h.nome_hidrometro, h.numero_serie, h.modelo,
              h.identificador_externo, h.data_instalacao, h.status, un.nome_unidade
       FROM hidrometro h
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE ${scope.sql}
       ORDER BY un.nome_unidade, h.numero_serie`,
      scope.params
    );
    res.json({ hidrometros: rows });
  } catch (error) {
    next(error);
  }
});

// Admin e Gestor podem cadastrar hidrômetros nas unidades acessíveis.
app.post('/api/hidrometros', requireCaseManager, async (req, res, next) => {
  const idUnidade = Number(req.body.id_unidade);
  const nomeHidrometro = String(req.body.nome_hidrometro || '').trim();
  const numeroSerie = normalizeHydrometerSerial(req.body.numero_serie);
  const dataInstalacao = String(req.body.data_instalacao || new Date().toISOString().slice(0, 10)).trim();
  if (!Number.isInteger(idUnidade) || idUnidade <= 0) return res.status(400).json({ erro: 'Selecione uma unidade válida.' });
  if (!nomeHidrometro) return res.status(400).json({ erro: 'Informe um nome para identificar o hidrômetro.' });
  if (!validHydrometerSerial(numeroSerie)) return res.status(400).json({ erro: 'O número de série deve ter 12 caracteres no formato DAAFFNNNNNNN: designação válida, ano com dois algarismos, duas letras de fabricante (sem I ou O) e sequência de sete dígitos.' });
  if (!dataInstalacao) return res.status(400).json({ erro: 'Informe a data de instalação.' });
  if (!dataIsoValida(dataInstalacao)) return res.status(400).json({ erro: 'Informe uma data de instalação válida.' });

  try {
    if (await dataInstalacaoEhFutura(dataInstalacao)) {
      return res.status(400).json({ erro: 'A data de instalação não pode ser posterior ao dia de hoje.' });
    }
    const scope = unitScope(req, 'un');
    const [units] = await pool.execute(
      `SELECT un.id_unidade FROM unidade un WHERE un.id_unidade = ? AND ${scope.sql}`,
      [idUnidade, ...scope.params]
    );
    if (!units.length) return res.status(403).json({ erro: 'Você não tem acesso à unidade selecionada.' });

    const [duplicate] = await pool.execute('SELECT id_hidrometro FROM hidrometro WHERE numero_serie = ? LIMIT 1', [numeroSerie]);
    if (duplicate.length) return res.status(409).json({ erro: 'Este número de série já está cadastrado em outro hidrômetro.' });

    const [result] = await pool.execute(
      `INSERT INTO hidrometro
       (id_unidade, nome_hidrometro, numero_serie, modelo, identificador_externo, data_instalacao, status)
       VALUES (?, ?, ?, ?, ?, ?, 'Ativo')`,
      [
        idUnidade,
        nomeHidrometro,
        numeroSerie,
        String(req.body.modelo || '').trim() || null,
        String(req.body.identificador_externo || '').trim() || null,
        dataInstalacao
      ]
    );
    res.status(201).json({ id_hidrometro: result.insertId, mensagem: 'Hidrômetro cadastrado.' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/dashboard', requireAuth, async (req, res, next) => {
  const defaultMonth = currentMonthValue();
  const selectedMonth = String(req.query.mes || defaultMonth).trim();
  const monthMatch = /^(\d{4})-(\d{2})$/.exec(selectedMonth);
  if (!monthMatch || Number(monthMatch[2]) < 1 || Number(monthMatch[2]) > 12) {
    return res.status(400).json({ erro: 'Selecione um mês válido para consultar os alertas.' });
  }
  if (selectedMonth > currentMonthValue()) return res.status(400).json({ erro: 'Não é possível consultar meses futuros.' });
  const year = Number(monthMatch[1]);
  const month = Number(monthMatch[2]);
  const alertMonthStart = `${selectedMonth}-01 00:00:00`;
  const nextMonth = new Date(Date.UTC(year, month, 1));
  const alertMonthEnd = `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, '0')}-01 00:00:00`;
  try {
    const scope = unitScope(req, 'un');
    const [[unitCount]] = await pool.execute(
      `SELECT COUNT(*) AS total FROM unidade un WHERE ${scope.sql}`,
      scope.params
    );
    const [[meterCount]] = await pool.execute(
      `SELECT COUNT(*) AS total
       FROM hidrometro h INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE ${scope.sql}`,
      scope.params
    );

    const monthStart = alertMonthStart;
    const [[consumption]] = await pool.execute(
      `SELECT COALESCE(SUM(r.consumo_periodo_m3), 0) AS total
       FROM registro_consumo r
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE ${scope.sql} AND r.data_hora_leitura >= ? AND r.data_hora_leitura < ?`,
      [...scope.params, monthStart, alertMonthEnd]
    );

    const [[totalAlerts]] = await pool.execute(
      `SELECT COUNT(*) AS total
       FROM alerta a
       INNER JOIN registro_consumo r ON r.id_registro = a.id_registro
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE ${scope.sql} AND a.data_hora >= ? AND a.data_hora < ?`,
      [...scope.params, alertMonthStart, alertMonthEnd]
    );

    const [recent] = await pool.execute(
      `SELECT r.id_registro, r.data_hora_leitura, r.leitura_total_m3, r.consumo_periodo_m3,
              h.numero_serie, un.nome_unidade
       FROM registro_consumo r
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE ${scope.sql} AND r.data_hora_leitura >= ? AND r.data_hora_leitura < ?
       ORDER BY r.data_hora_leitura DESC, r.id_registro DESC
       LIMIT 8`,
      [...scope.params, alertMonthStart, alertMonthEnd]
    );

    const [avisosPorHora] = await pool.execute(
      `SELECT HOUR(a.data_hora) AS hora, COUNT(*) AS quantidade
       FROM alerta a
       INNER JOIN registro_consumo r ON r.id_registro = a.id_registro
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE ${scope.sql}
         AND a.data_hora >= ? AND a.data_hora < ?
       GROUP BY HOUR(a.data_hora) ORDER BY HOUR(a.data_hora)`,
      [...scope.params, alertMonthStart, alertMonthEnd]
    );

    res.json({
      resumo: {
        unidades: Number(unitCount.total),
        hidrometros: Number(meterCount.total),
        consumoMes: Number(consumption.total),
        avisosRegistrados: Number(totalAlerts.total)
      },
      recentes: recent,
      avisosPorHora
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/consumo', requireAuth, async (req, res, next) => {
  try {
    const scope = unitScope(req, 'un');
    const [rows] = await pool.execute(
      `SELECT r.id_registro, r.data_hora_leitura, r.leitura_total_m3, r.consumo_periodo_m3, r.id_externo,
              h.numero_serie, un.nome_unidade
       FROM registro_consumo r
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE ${scope.sql}
       ORDER BY r.data_hora_leitura DESC, r.id_registro DESC
       LIMIT 50`,
      scope.params
    );
    res.json({ registros: rows });
  } catch (error) {
    next(error);
  }
});

app.get('/api/consumo/dashboard', requireAuth, async (req, res, next) => {
  const idUnidade = Number(req.query.id_unidade);
  const mes = String(req.query.mes || '').trim();
  const matchMes = /^(\d{4})-(\d{2})$/.exec(mes);
  if (!Number.isInteger(idUnidade) || idUnidade <= 0) return res.status(400).json({ erro: 'Selecione uma unidade válida.' });
  if (!matchMes || Number(matchMes[2]) < 1 || Number(matchMes[2]) > 12) return res.status(400).json({ erro: 'Selecione um mês válido para consultar o consumo.' });
  if (mes > currentMonthValue()) return res.status(400).json({ erro: 'Não é possível consultar meses futuros.' });
  try {
    const scope = unitScope(req, 'un');
    const [units] = await pool.execute(`SELECT un.id_unidade, un.nome_unidade FROM unidade un WHERE un.id_unidade = ? AND ${scope.sql}`, [idUnidade, ...scope.params]);
    if (!units.length) return res.status(403).json({ erro: 'Você não tem acesso à unidade selecionada.' });
    const monthStart = `${mes}-01 00:00:00`;
    const year = Number(matchMes[1]);
    const month = Number(matchMes[2]);
    const nextMonthDate = new Date(Date.UTC(year, month, 1));
    const nextMonth = `${nextMonthDate.getUTCFullYear()}-${String(nextMonthDate.getUTCMonth() + 1).padStart(2, '0')}-01 00:00:00`;
    const [goals] = await pool.execute(
      `SELECT id_meta, limite_consumo_m3, periodo_inicio, periodo_fim, descricao
       FROM meta_consumo WHERE id_unidade = ? AND DATE_FORMAT(periodo_inicio, '%Y-%m') = ?
       ORDER BY periodo_inicio DESC LIMIT 1`,
      [idUnidade, mes]
    );
    const [daily] = await pool.execute(
      `SELECT DATE(r.data_hora_leitura) AS dia, SUM(r.consumo_periodo_m3) AS consumo
       FROM registro_consumo r INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       WHERE h.id_unidade = ? AND r.data_hora_leitura >= ? AND r.data_hora_leitura < ?
       GROUP BY DATE(r.data_hora_leitura) ORDER BY dia`,
      [idUnidade, monthStart, nextMonth]
    );
    const [records] = await pool.execute(
      `SELECT r.id_registro, r.data_hora_leitura, r.leitura_total_m3, r.consumo_periodo_m3, r.id_externo, h.numero_serie, un.nome_unidade
       FROM registro_consumo r INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE h.id_unidade = ? ORDER BY r.data_hora_leitura DESC, r.id_registro DESC LIMIT 50`,
      [idUnidade]
    );
    let acumulado = 0;
    const serie = daily.map((row) => { acumulado += Number(row.consumo); return { dia: row.dia, consumo: Number(row.consumo), acumulado: Math.round(acumulado * 1000) / 1000 }; });
    res.json({ unidade: units[0], meta: goals[0] || null, consumoMes: acumulado, serie, registros: records });
  } catch (error) { next(error); }
});

// Compara o consumo das unidades selecionadas nos seis meses até o mês escolhido.
app.get('/api/consumo/historico', requireAuth, async (req, res, next) => {
  const ids = [...new Set(String(req.query.unidades || '').split(',').map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  const mes = String(req.query.mes || '').trim();
  const matchMes = /^(\d{4})-(\d{2})$/.exec(mes);
  if (!ids.length || ids.length > 30) return res.status(400).json({ erro: 'Selecione de uma a 30 unidades para comparar.' });
  if (!matchMes || Number(matchMes[2]) < 1 || Number(matchMes[2]) > 12) return res.status(400).json({ erro: 'Selecione um mês válido para consultar o histórico.' });
  if (mes > currentMonthValue()) return res.status(400).json({ erro: 'Não é possível consultar meses futuros.' });
  try {
    const scope = unitScope(req, 'un');
    const placeholders = ids.map(() => '?').join(',');
    const [accessible] = await pool.execute(
      `SELECT un.id_unidade FROM unidade un WHERE un.id_unidade IN (${placeholders}) AND ${scope.sql}`,
      [...ids, ...scope.params]
    );
    if (accessible.length !== ids.length) return res.status(403).json({ erro: 'Uma ou mais unidades não estão disponíveis para seu usuário.' });
    const selectedDate = new Date(Date.UTC(Number(matchMes[1]), Number(matchMes[2]) - 1, 1));
    const startDate = new Date(Date.UTC(selectedDate.getUTCFullYear(), selectedDate.getUTCMonth() - 5, 1));
    const startMonth = `${startDate.getUTCFullYear()}-${String(startDate.getUTCMonth() + 1).padStart(2, '0')}-01 00:00:00`;
    const nextMonthDate = new Date(Date.UTC(selectedDate.getUTCFullYear(), selectedDate.getUTCMonth() + 1, 1));
    const endMonth = `${nextMonthDate.getUTCFullYear()}-${String(nextMonthDate.getUTCMonth() + 1).padStart(2, '0')}-01 00:00:00`;
    const [rows] = await pool.execute(
      `SELECT un.id_unidade, un.nome_unidade, DATE_FORMAT(r.data_hora_leitura, '%Y-%m') AS mes,
              COALESCE(SUM(r.consumo_periodo_m3), 0) AS consumo
       FROM unidade un
       LEFT JOIN hidrometro h ON h.id_unidade = un.id_unidade
       LEFT JOIN registro_consumo r ON r.id_hidrometro = h.id_hidrometro
         AND r.data_hora_leitura >= ? AND r.data_hora_leitura < ?
       WHERE un.id_empresa = ? AND un.id_unidade IN (${placeholders})
       GROUP BY un.id_unidade, un.nome_unidade, DATE_FORMAT(r.data_hora_leitura, '%Y-%m')
       ORDER BY mes, un.nome_unidade`,
      [startMonth, endMonth, req.session.user.id_empresa, ...ids]
    );
    const [goals] = await pool.execute(
      `SELECT m.id_unidade, DATE_FORMAT(m.periodo_inicio, '%Y-%m') AS mes,
              COALESCE(SUM(m.limite_consumo_m3), 0) AS limite
       FROM meta_consumo m
       INNER JOIN unidade un ON un.id_unidade = m.id_unidade
       WHERE un.id_empresa = ? AND m.id_unidade IN (${placeholders})
         AND m.periodo_inicio >= ? AND m.periodo_inicio < ? AND m.status <> 'Cancelada'
       GROUP BY m.id_unidade, DATE_FORMAT(m.periodo_inicio, '%Y-%m')
       ORDER BY mes, m.id_unidade`,
      [req.session.user.id_empresa, ...ids, startMonth.slice(0, 10), endMonth.slice(0, 10)]
    );
    res.json({ historico: rows, metas: goals });
  } catch (error) { next(error); }
});

app.get('/api/configuracoes/unidades', requireCaseManager, async (req, res, next) => {
  try {
    const scope = unitScope(req, 'un');
    const [rows] = await pool.execute(`SELECT un.id_unidade, un.nome_unidade, COALESCE(c.percentual_alerta_preventivo, 80.00) AS percentual_alerta_preventivo, COALESCE(c.percentual_aumento_habitual, 20.00) AS percentual_aumento_habitual FROM unidade un LEFT JOIN configuracao_unidade c ON c.id_unidade = un.id_unidade WHERE ${scope.sql} ORDER BY un.nome_unidade`, scope.params);
    res.json({ configuracoes: rows });
  } catch (error) { next(error); }
});

app.put('/api/configuracoes/unidades/:id', requireCaseManager, async (req, res, next) => {
  const id = Number(req.params.id), percentual = Number(req.body.percentual_alerta_preventivo), aumento = Number(req.body.percentual_aumento_habitual ?? 20);
  if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(percentual) || percentual <= 0 || percentual >= 100 || !Number.isFinite(aumento) || aumento < 0 || aumento > 500) return res.status(400).json({ erro: 'Informe um percentual preventivo entre 1 e 99 e um aumento habitual entre 0 e 500%.' });
  try {
    const scope = unitScope(req, 'un');
    const [units] = await pool.execute(`SELECT un.id_unidade FROM unidade un WHERE un.id_unidade = ? AND ${scope.sql}`, [id, ...scope.params]);
    if (!units.length) return res.status(404).json({ erro: 'Unidade não encontrada nas unidades acessíveis.' });
    await pool.execute(`INSERT INTO configuracao_unidade (id_unidade, percentual_alerta_preventivo, percentual_aumento_habitual) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE percentual_alerta_preventivo = VALUES(percentual_alerta_preventivo), percentual_aumento_habitual = VALUES(percentual_aumento_habitual)`, [id, percentual, aumento]);
    res.json({ mensagem: 'Preferências de alertas salvas.' });
  } catch (error) { next(error); }
});

app.get('/api/historico-consumo', requireCaseManager, async (req, res, next) => {
  try {
    const scope = unitScope(req, 'un');
    const unitId = req.query.id_unidade ? Number(req.query.id_unidade) : null;
    if (req.query.id_unidade && (!Number.isInteger(unitId) || unitId <= 0)) return res.status(400).json({ erro: 'Unidade inválida.' });
    const [rows] = await pool.execute(`SELECT hc.*, fu.codigo_fornecimento, (hc.leitura_atual_m3 - hc.leitura_anterior_m3) AS consumo_faturado_m3, un.id_unidade, un.nome_unidade FROM historico_consumo hc INNER JOIN fornecimento_unidade fu ON fu.id_fornecimento = hc.id_fornecimento INNER JOIN unidade un ON un.id_unidade = fu.id_unidade WHERE ${scope.sql}${unitId ? ' AND un.id_unidade = ?' : ''} ORDER BY hc.periodo_referencia DESC, un.nome_unidade`, [...scope.params, ...(unitId ? [unitId] : [])]);
    res.json({ historico: rows });
  } catch (error) { next(error); }
});

app.post('/api/historico-consumo', requireCaseManager, async (req, res, next) => {
  const idUnidade = Number(req.body.id_unidade), periodo = String(req.body.periodo_referencia || '').trim();
  const anteriorInput = String(req.body.leitura_anterior_m3 ?? '').trim();
  const atualInput = String(req.body.leitura_atual_m3 ?? '').trim();
  const valorInput = String(req.body.valor_conta ?? '').trim();
  const anterior = Number(anteriorInput), atual = Number(atualInput), valor = Number(valorInput);
  const codigoInformado = String(req.body.codigo_fornecimento || '').trim();
  if (!Number.isInteger(idUnidade) || idUnidade <= 0) return res.status(400).json({ erro: 'Selecione a unidade da conta.' });
  if (!/^\d{4}-\d{2}$/.test(periodo) || Number(periodo.slice(5)) < 1 || Number(periodo.slice(5)) > 12) return res.status(400).json({ erro: 'Informe o mês e o ano de referência da conta.' });
  if (!anteriorInput || !Number.isFinite(anterior) || anterior < 0) return res.status(400).json({ erro: 'Informe uma leitura anterior válida, igual ou maior que zero.' });
  if (!atualInput || !Number.isFinite(atual) || atual < anterior) return res.status(400).json({ erro: 'A leitura atual precisa ser igual ou maior que a leitura anterior.' });
  if (!valorInput || !Number.isFinite(valor) || valor < 0) return res.status(400).json({ erro: 'Informe um valor de conta válido, igual ou maior que R$ 0,00.' });
  if (codigoInformado.length > 40) return res.status(400).json({ erro: 'O código de fornecimento deve ter no máximo 40 caracteres.' });
  try {
    const scope = unitScope(req, 'un');
    const [units] = await pool.execute(`SELECT un.id_unidade FROM unidade un WHERE un.id_unidade = ? AND ${scope.sql}`, [idUnidade, ...scope.params]);
    if (!units.length) return res.status(403).json({ erro: 'Você não tem acesso à unidade selecionada.' });
    const [duplicate] = await pool.execute(`SELECT hc.id_historico FROM historico_consumo hc INNER JOIN fornecimento_unidade fu ON fu.id_fornecimento = hc.id_fornecimento WHERE fu.id_unidade = ? AND hc.periodo_referencia = ? LIMIT 1`, [idUnidade, `${periodo}-01`]);
    if (duplicate.length) return res.status(409).json({ erro: 'Já existe uma conta registrada para essa unidade nesse mês.' });
    const [supplies] = codigoInformado
      ? await pool.execute('SELECT id_fornecimento FROM fornecimento_unidade WHERE id_unidade = ? AND codigo_fornecimento = ?', [idUnidade, codigoInformado])
      : await pool.execute('SELECT id_fornecimento FROM fornecimento_unidade WHERE id_unidade = ? ORDER BY id_fornecimento LIMIT 1', [idUnidade]);
    let idFornecimento = supplies[0]?.id_fornecimento;
    if (!idFornecimento) {
      const code = codigoInformado || `DEMO-UN-${idUnidade}`;
      const [supply] = await pool.execute('INSERT INTO fornecimento_unidade (id_unidade, codigo_fornecimento) VALUES (?, ?)', [idUnidade, code]);
      idFornecimento = supply.insertId;
    }
    await pool.execute(`INSERT INTO historico_consumo (id_fornecimento, periodo_referencia, leitura_anterior_m3, leitura_atual_m3, valor_conta, origem) VALUES (?, ?, ?, ?, ?, 'Manual')`, [idFornecimento, `${periodo}-01`, anterior, atual, valor]);
    res.status(201).json({ mensagem: 'Conta fictícia adicionada ao histórico.' });
  } catch (error) { next(error); }
});

// Lista metas mensais e calcula o consumo acumulado de cada unidade no período.
app.get('/api/metas', requireCaseManager, async (req, res, next) => {
  try {
    const scope = unitScope(req, 'un');
    const [rows] = await pool.execute(
      `SELECT m.id_meta, m.id_unidade, un.nome_unidade,
              m.periodo_inicio, m.periodo_fim, m.limite_consumo_m3,
              m.descricao, m.status, COALESCE(c.consumo_real, 0) AS consumo_real
       FROM meta_consumo m
       INNER JOIN unidade un ON un.id_unidade = m.id_unidade
       LEFT JOIN (
         SELECT m2.id_meta, COALESCE(SUM(r.consumo_periodo_m3), 0) AS consumo_real
         FROM meta_consumo m2
         LEFT JOIN hidrometro h ON h.id_unidade = m2.id_unidade
         LEFT JOIN registro_consumo r
           ON r.id_hidrometro = h.id_hidrometro
           AND r.data_hora_leitura >= CONCAT(m2.periodo_inicio, ' 00:00:00')
           AND r.data_hora_leitura < DATE_ADD(m2.periodo_fim, INTERVAL 1 DAY)
         GROUP BY m2.id_meta
       ) c ON c.id_meta = m.id_meta
       WHERE ${scope.sql}
       ORDER BY m.periodo_inicio DESC, un.nome_unidade`,
      scope.params
    );
    res.json({ metas: rows });
  } catch (error) {
    next(error);
  }
});

// O administrador define uma meta mensal de consumo para uma unidade da empresa.
app.post('/api/metas', requireCaseManager, async (req, res, next) => {
  const idUnidade = Number(req.body.id_unidade);
  const periodo = String(req.body.periodo || '').trim();
  const limite = Number(req.body.limite_consumo_m3);
  const descricao = String(req.body.descricao || '').trim();
  const rawReduction = req.body.percentual_reducao;
  const percentualReducao = rawReduction === undefined ? null : Number(rawReduction);

  if (!Number.isInteger(idUnidade) || idUnidade <= 0) {
    return res.status(400).json({ erro: 'Selecione uma unidade válida.' });
  }
  const match = /^(\d{4})-(\d{2})$/.exec(periodo);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) {
    return res.status(400).json({ erro: 'Selecione um mês válido para a meta.' });
  }
  if (periodo > currentMonthValue()) return res.status(400).json({ erro: 'Não é possível cadastrar metas para meses futuros.' });
  if (!Number.isFinite(limite) || limite <= 0) {
    return res.status(400).json({ erro: 'O limite mensal precisa ser maior que zero.' });
  }
  if (rawReduction !== undefined && (rawReduction === '' || rawReduction === null || !Number.isFinite(percentualReducao) || percentualReducao < 0 || percentualReducao >= 100)) {
    return res.status(400).json({ erro: 'O percentual de redução da meta deve ser igual ou maior que 0% e menor que 100%.' });
  }
  if (descricao.length > 255) {
    return res.status(400).json({ erro: 'A descrição deve ter até 255 caracteres.' });
  }

  const ano = Number(match[1]);
  const mes = Number(match[2]);
  const periodoInicio = `${match[1]}-${match[2]}-01`;
  const ultimoDia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const periodoFim = `${match[1]}-${match[2]}-${String(ultimoDia).padStart(2, '0')}`;

  try {
    const unitAccess = unitScope(req, 'un');
    const [units] = await pool.execute(`SELECT un.id_unidade FROM unidade un WHERE un.id_unidade = ? AND ${unitAccess.sql}`, [idUnidade, ...unitAccess.params]);
    if (!units.length) {
      return res.status(403).json({ erro: 'Você não tem acesso à unidade selecionada.' });
    }

    const [duplicadas] = await pool.execute(
      `SELECT id_meta FROM meta_consumo
       WHERE id_unidade = ? AND periodo_inicio = ? AND periodo_fim = ?
       LIMIT 1`,
      [idUnidade, periodoInicio, periodoFim]
    );
    if (duplicadas.length) {
      return res.status(409).json({ erro: 'Já existe uma meta cadastrada para essa unidade neste mês.' });
    }

    const [result] = await pool.execute(
      `INSERT INTO meta_consumo
       (id_unidade, periodo_inicio, periodo_fim, limite_consumo_m3, descricao, status)
       VALUES (?, ?, ?, ?, ?, 'Ativa')`,
      [idUnidade, periodoInicio, periodoFim, limite, descricao || null]
    );

    let alertasCriados = 0;
    try {
      alertasCriados = await verificarMetasExcedidas(req.session.user.id_empresa, idUnidade);
    } catch (checkError) {
      console.error('A meta foi salva, mas não foi possível verificar o consumo atual:', checkError.message);
    }
    const mensagem = alertasCriados
      ? 'Meta cadastrada. O consumo atingiu um nível de alerta e o evento foi registrado na aba Alertas.'
      : 'Meta mensal cadastrada com sucesso.';
    res.status(201).json({ id_meta: result.insertId, mensagem, alertasGerados: alertasCriados });
  } catch (error) {
    next(error);
  }
});

app.get('/api/tarefas', requireAuth, async (req, res, next) => {
  try {
    let sql = `SELECT t.id_tarefa, t.id_unidade, t.id_usuario_criador, t.id_usuario_responsavel,
                      t.titulo, t.descricao, t.prazo, t.status, t.resultado, t.resultado_esperado, t.data_criacao,
                      un.nome_unidade, resp.nome AS nome_responsavel, criador.nome AS nome_criador
               FROM tarefa t INNER JOIN unidade un ON un.id_unidade = t.id_unidade
               INNER JOIN usuario resp ON resp.id_usuario = t.id_usuario_responsavel
               INNER JOIN usuario criador ON criador.id_usuario = t.id_usuario_criador`;
    const scope = unitScope(req, 'un');
    sql += ` WHERE ${scope.sql}`;
    const params = [...scope.params];
    if (req.session.user.perfil === 'Operador') {
      sql += ' AND t.id_usuario_responsavel = ?';
      params.push(req.session.user.id_usuario);
    }
    const historico = req.query.historico === '1';
    sql += historico
      ? " AND t.status IN ('Concluida', 'Cancelada')"
      : " AND t.status NOT IN ('Concluida', 'Cancelada')";
    sql += ' ORDER BY FIELD(t.status, \'Pendente\', \'Em andamento\', \'Concluida\', \'Cancelada\'), t.prazo, t.id_tarefa DESC';
    const [rows] = await pool.execute(sql, params);
    res.json({ tarefas: rows });
  } catch (error) { next(error); }
});

app.post('/api/tarefas', requireCaseManager, async (req, res, next) => {
  const idUnidade = Number(req.body.id_unidade);
  const idResponsavel = Number(req.body.id_usuario_responsavel);
  const titulo = String(req.body.titulo || '').trim();
  const resultadoEsperado = String(req.body.resultado_esperado || '').trim();
  const descricao = String(req.body.descricao || '').trim();
  const prazo = String(req.body.prazo || '').trim() || null;
  if (!Number.isInteger(idUnidade) || idUnidade <= 0) return res.status(400).json({ erro: 'Selecione uma unidade válida.' });
  if (!Number.isInteger(idResponsavel) || idResponsavel <= 0) return res.status(400).json({ erro: 'Selecione um operador responsável.' });
  if (!titulo || titulo.length > 120) return res.status(400).json({ erro: 'Informe um título de até 120 caracteres.' });
  if (!resultadoEsperado) return res.status(400).json({ erro: 'Informe o resultado esperado para a tarefa.' });
  if (!prazo || !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(prazo)) return res.status(400).json({ erro: 'Informe uma data e um horário válidos para o prazo da tarefa.' });
  try {
    const scope = unitScope(req, 'un');
    const [units] = await pool.execute(`SELECT un.id_unidade FROM unidade un WHERE un.id_unidade = ? AND ${scope.sql}`, [idUnidade, ...scope.params]);
    if (!units.length) return res.status(403).json({ erro: 'Você não tem acesso à unidade selecionada.' });
    const [operators] = await pool.execute(`SELECT u.id_usuario FROM usuario u INNER JOIN usuario_unidade uu ON uu.id_usuario = u.id_usuario WHERE u.id_usuario = ? AND u.id_empresa = ? AND uu.id_unidade = ? AND u.perfil = 'Operador' AND u.status = 'Ativo'`, [idResponsavel, req.session.user.id_empresa, idUnidade]);
    if (!operators.length) return res.status(400).json({ erro: 'O responsável precisa ser um operador ativo associado à unidade.' });
    const [result] = await pool.execute(`INSERT INTO tarefa (id_unidade, id_usuario_criador, id_usuario_responsavel, titulo, descricao, resultado_esperado, prazo) VALUES (?, ?, ?, ?, ?, ?, ?)`, [idUnidade, req.session.user.id_usuario, idResponsavel, titulo, descricao || null, resultadoEsperado, prazo]);
    res.status(201).json({ id_tarefa: result.insertId, mensagem: 'Tarefa criada e atribuída ao operador.' });
  } catch (error) { next(error); }
});

app.put('/api/tarefas/:id', requireAuth, async (req, res, next) => {
  const id = Number(req.params.id);
  const status = String(req.body.status || 'Pendente');
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erro: 'Tarefa inválida.' });
  if (!['Pendente', 'Em andamento', 'Concluida', 'Cancelada'].includes(status)) return res.status(400).json({ erro: 'Status de tarefa inválido.' });
  try {
    const manager = ['Admin_Empresa', 'Gestor'].includes(req.session.user.perfil);
    const scope = unitScope(req, 'un');
    const sql = `SELECT t.id_tarefa, t.id_unidade, t.id_usuario_responsavel, t.prazo, t.resultado FROM tarefa t INNER JOIN unidade un ON un.id_unidade = t.id_unidade WHERE t.id_tarefa = ? AND ${scope.sql}${manager ? '' : ' AND t.id_usuario_responsavel = ?'}`;
    const params = [id, ...scope.params, ...(manager ? [] : [req.session.user.id_usuario])];
    const [rows] = await pool.execute(sql, params);
    if (!rows.length) return res.status(404).json({ erro: 'Tarefa não encontrada nas unidades acessíveis.' });
    if (!manager && Number(rows[0].id_usuario_responsavel) !== Number(req.session.user.id_usuario)) return res.status(403).json({ erro: 'Você só pode atualizar tarefas atribuídas a você.' });
    const resultadoAtualizado = String(req.body.resultado ?? rows[0].resultado ?? '').trim();
    if (status === 'Concluida' && !resultadoAtualizado) return res.status(400).json({ erro: 'Informe o que foi realizado ou resolvido antes de concluir a tarefa.' });
    if (manager) {
      const idResponsavel = Number(req.body.id_usuario_responsavel || rows[0].id_usuario_responsavel);
      const titulo = String(req.body.titulo || '').trim();
      const resultadoEsperado = String(req.body.resultado_esperado || '').trim();
      if (!titulo || titulo.length > 120) return res.status(400).json({ erro: 'Informe um título de até 120 caracteres.' });
      if (!resultadoEsperado) return res.status(400).json({ erro: 'Informe o resultado esperado para a tarefa.' });
      const prazo = String(req.body.prazo || '').trim();
      if (!prazo || !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(prazo)) return res.status(400).json({ erro: 'Informe uma data e um horário válidos para o prazo da tarefa.' });
      const [operators] = await pool.execute(`SELECT u.id_usuario FROM usuario u INNER JOIN usuario_unidade uu ON uu.id_usuario = u.id_usuario WHERE u.id_usuario = ? AND u.id_empresa = ? AND uu.id_unidade = ? AND u.perfil = 'Operador' AND u.status = 'Ativo'`, [idResponsavel, req.session.user.id_empresa, rows[0].id_unidade]);
      if (!operators.length) return res.status(400).json({ erro: 'O responsável precisa ser um operador ativo associado à unidade.' });
      await pool.execute(`UPDATE tarefa SET titulo = ?, descricao = ?, prazo = ?, status = ?, id_usuario_responsavel = ?, resultado_esperado = ?, resultado = ? WHERE id_tarefa = ? AND id_unidade = ?`, [titulo, String(req.body.descricao || '').trim() || null, prazo, status, idResponsavel, resultadoEsperado, resultadoAtualizado || null, id, rows[0].id_unidade]);
    } else {
      await pool.execute('UPDATE tarefa SET status = ?, resultado = ? WHERE id_tarefa = ? AND id_unidade = ? AND id_usuario_responsavel = ?', [status, resultadoAtualizado || null, id, rows[0].id_unidade, req.session.user.id_usuario]);
    }
    res.json({ mensagem: 'Tarefa atualizada.' });
  } catch (error) { next(error); }
});

// Lista os alertas de consumo e o contexto da unidade relacionada.
app.get('/api/alertas/pendentes/contagem', requireAuth, async (req, res, next) => {
  try {
    const scope = unitScope(req, 'un');
    const [[row]] = await pool.execute(
      `SELECT COUNT(*) AS total
       FROM alerta a
       INNER JOIN registro_consumo r ON r.id_registro = a.id_registro
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE ${scope.sql}
         AND NOT (
           EXISTS (SELECT 1 FROM inspecao ix WHERE ix.id_alerta = a.id_alerta)
           AND NOT EXISTS (
             SELECT 1 FROM inspecao ix
             WHERE ix.id_alerta = a.id_alerta AND (
               ix.status <> 'Concluida' OR ix.problema_identificado IS NULL
               OR (ix.problema_identificado = 1 AND COALESCE(ix.problema_resolvido, 0) <> 1)
             )
           )
         )`,
      scope.params
    );
    res.json({ pendentes: Number(row.total) });
  } catch (error) { next(error); }
});

app.get('/api/alertas', requireAuth, async (req, res, next) => {
  try {
    const scope = unitScope(req, 'un');
    const [rows] = await pool.execute(
      `SELECT a.id_alerta, a.id_registro, a.id_meta,
              a.tipo_alerta, REPLACE(a.descricao, ' (hipótese, não confirmação)', '') AS descricao, a.data_hora, a.nivel,
              CASE
                WHEN EXISTS (SELECT 1 FROM inspecao i WHERE i.id_alerta = a.id_alerta)
                 AND NOT EXISTS (
                   SELECT 1 FROM inspecao i
                   WHERE i.id_alerta = a.id_alerta AND (
                     i.status <> 'Concluida'
                     OR i.problema_identificado IS NULL
                     OR (i.problema_identificado = 1 AND COALESCE(i.problema_resolvido, 0) <> 1)
                   )
                 ) THEN 1
                ELSE 0
              END AS atendido,
              r.data_hora_leitura, r.leitura_total_m3, r.id_externo, r.consumo_periodo_m3,
              h.nome_hidrometro, h.numero_serie, un.id_unidade, un.nome_unidade,
              m.limite_consumo_m3
       FROM alerta a
       INNER JOIN registro_consumo r ON r.id_registro = a.id_registro
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       LEFT JOIN meta_consumo m ON m.id_meta = a.id_meta AND m.id_unidade = un.id_unidade
       WHERE ${scope.sql}
       ORDER BY a.data_hora DESC, a.id_alerta DESC`,
      scope.params
    );
    res.json({ alertas: rows });
  } catch (error) {
    next(error);
  }
});

// Lista operadores ativos vinculados à unidade escolhida.
app.get('/api/operadores', requireAuth, async (req, res, next) => {
  const idUnidade = Number(req.query.id_unidade);
  if (!Number.isInteger(idUnidade) || idUnidade <= 0) {
    return res.status(400).json({ erro: 'Selecione uma unidade válida.' });
  }
  try {
    const scope = unitScope(req, 'un');
    const [units] = await pool.execute(
      `SELECT un.id_unidade FROM unidade un WHERE un.id_unidade = ? AND ${scope.sql}`,
      [idUnidade, ...scope.params]
    );
    if (!units.length) return res.status(403).json({ erro: 'Você não tem acesso à unidade selecionada.' });
    const [rows] = await pool.execute(
      `SELECT u.id_usuario, u.nome
       FROM usuario u
       INNER JOIN usuario_unidade uu ON uu.id_usuario = u.id_usuario
       WHERE u.id_empresa = ? AND uu.id_unidade = ? AND u.perfil = 'Operador' AND u.status = 'Ativo'
       ORDER BY u.nome`,
      [req.session.user.id_empresa, idUnidade]
    );
    res.json({ operadores: rows });
  } catch (error) { next(error); }
});

// Lista inspeções; para operadores, mostra apenas os registros atribuídos ao próprio usuário.
app.get('/api/inspecoes', requireAuth, async (req, res, next) => {
  try {
    const scope = unitScope(req, 'un');
    const operadorFilter = req.session.user.perfil === 'Operador' ? ' AND i.id_usuario_responsavel = ?' : '';
    const params = [...scope.params];
    if (operadorFilter) params.push(req.session.user.id_usuario);
    const [rows] = await pool.execute(
      `SELECT i.id_inspecao, i.id_alerta, i.id_usuario_responsavel,
              i.data_inspecao, i.descricao, i.resultado, i.status, i.problema_identificado, i.problema_resolvido,
              a.tipo_alerta,
              un.id_unidade, un.nome_unidade, u.nome AS nome_responsavel
       FROM inspecao i
       INNER JOIN alerta a ON a.id_alerta = i.id_alerta
       INNER JOIN registro_consumo r ON r.id_registro = a.id_registro
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       INNER JOIN usuario u ON u.id_usuario = i.id_usuario_responsavel
       WHERE ${scope.sql}${operadorFilter}
       ORDER BY i.data_inspecao DESC, i.id_inspecao DESC`,
      params
    );
    res.json({ inspecoes: rows });
  } catch (error) { next(error); }
});

// O Gestor registra o atendimento e atribui o responsável na própria inspeção.
app.post('/api/inspecoes', requireCaseManager, async (req, res, next) => {
  const idAlerta = Number(req.body.id_alerta);
  const idResponsavel = Number(req.body.id_usuario_responsavel);
  const dataInspecao = String(req.body.data_inspecao || '').trim().replace('T', ' ');
  const descricao = String(req.body.descricao || '').trim();
  const resultado = String(req.body.resultado || '').trim();
  const status = String(req.body.status || 'Agendada');
  const problemaIdentificado = req.body.problema_identificado === 'true' || req.body.problema_identificado === true ? 1 : (req.body.problema_identificado === 'false' || req.body.problema_identificado === false ? 0 : null);
  const problemaResolvido = req.body.problema_resolvido === 'true' || req.body.problema_resolvido === true ? 1 : (req.body.problema_resolvido === 'false' || req.body.problema_resolvido === false ? 0 : null);
  if (!Number.isInteger(idAlerta) || idAlerta <= 0) return res.status(400).json({ erro: 'Selecione um alerta válido.' });
  if (!Number.isInteger(idResponsavel) || idResponsavel <= 0) return res.status(400).json({ erro: 'Selecione o operador responsável pela inspeção.' });
  if (!dataInspecao) return res.status(400).json({ erro: 'Informe a data e hora da inspeção.' });
  if (!descricao) return res.status(400).json({ erro: 'Informe a descrição da inspeção.' });
  if (!['Agendada', 'Em andamento', 'Concluida', 'Cancelada'].includes(status)) return res.status(400).json({ erro: 'Status de inspeção inválido.' });
  if (status === 'Concluida' && !resultado) return res.status(400).json({ erro: 'Informe o resultado antes de concluir a inspeção.' });
  try {
    const scope = unitScope(req, 'un');
    const [alerts] = await pool.execute(
      `SELECT a.id_alerta, un.id_unidade
       FROM alerta a
       INNER JOIN registro_consumo r ON r.id_registro = a.id_registro
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE a.id_alerta = ? AND ${scope.sql}`,
      [idAlerta, ...scope.params]
    );
    if (!alerts.length) return res.status(404).json({ erro: 'Alerta não encontrado nas unidades acessíveis.' });
    const idUnidade = alerts[0].id_unidade;
    const [operators] = await pool.execute(
      `SELECT u.id_usuario FROM usuario u
       INNER JOIN usuario_unidade uu ON uu.id_usuario = u.id_usuario
       WHERE u.id_usuario = ? AND u.id_empresa = ? AND uu.id_unidade = ?
         AND u.perfil = 'Operador' AND u.status = 'Ativo'`,
      [idResponsavel, req.session.user.id_empresa, idUnidade]
    );
    if (!operators.length) return res.status(400).json({ erro: 'O operador selecionado precisa estar ativo e associado à unidade do alerta.' });
    const normalizedDate = dataInspecao.length === 16 ? `${dataInspecao}:00` : dataInspecao;
    const [result] = await pool.execute(
      `INSERT INTO inspecao (id_alerta, id_usuario_responsavel, data_inspecao, descricao, resultado, status, problema_identificado, problema_resolvido)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [idAlerta, idResponsavel, normalizedDate, descricao, resultado || null, status, problemaIdentificado, problemaResolvido]
    );
    res.status(201).json({ id_inspecao: result.insertId, mensagem: 'Inspeção registrada.' });
  } catch (error) { next(error); }
});

app.put('/api/inspecoes/:id', requireAuth, async (req, res, next) => {
  const id = Number(req.params.id);
  const idResponsavel = Number(req.body.id_usuario_responsavel);
  const dataInspecao = String(req.body.data_inspecao || '').trim().replace('T', ' ');
  const descricao = String(req.body.descricao || '').trim();
  const resultado = String(req.body.resultado || '').trim();
  const status = String(req.body.status || 'Agendada');
  const problemaIdentificado = req.body.problema_identificado === 'true' || req.body.problema_identificado === true ? 1 : (req.body.problema_identificado === 'false' || req.body.problema_identificado === false ? 0 : null);
  const problemaResolvido = req.body.problema_resolvido === 'true' || req.body.problema_resolvido === true ? 1 : (req.body.problema_resolvido === 'false' || req.body.problema_resolvido === false ? 0 : null);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erro: 'Inspeção inválida.' });
  if (!Number.isInteger(idResponsavel) || idResponsavel <= 0) return res.status(400).json({ erro: 'Selecione o operador responsável.' });
  if (!dataInspecao) return res.status(400).json({ erro: 'Informe a data e hora da inspeção.' });
  if (!descricao) return res.status(400).json({ erro: 'Informe a descrição da inspeção.' });
  if (!['Agendada', 'Em andamento', 'Concluida', 'Cancelada'].includes(status)) return res.status(400).json({ erro: 'Status de inspeção inválido.' });
  if (status === 'Concluida' && !resultado) return res.status(400).json({ erro: 'Informe o resultado antes de concluir a inspeção.' });
  try {
    const scope = unitScope(req, 'un');
    const [inspections] = await pool.execute(
      `SELECT i.id_inspecao, i.id_alerta, i.id_usuario_responsavel,
              un.id_unidade
       FROM inspecao i
       INNER JOIN alerta a ON a.id_alerta = i.id_alerta
       INNER JOIN registro_consumo r ON r.id_registro = a.id_registro
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE i.id_inspecao = ? AND ${scope.sql}`,
      [id, ...scope.params]
    );
    if (!inspections.length) return res.status(404).json({ erro: 'Inspeção não encontrada nas unidades acessíveis.' });
    const inspection = inspections[0];
    const isManager = ['Admin_Empresa', 'Gestor'].includes(req.session.user.perfil);
    if (!isManager && Number(inspection.id_usuario_responsavel) !== Number(req.session.user.id_usuario)) {
      return res.status(403).json({ erro: 'Você só pode atualizar inspeções atribuídas ao seu usuário.' });
    }
    if (!isManager && idResponsavel !== Number(req.session.user.id_usuario)) {
      return res.status(403).json({ erro: 'Um operador não pode transferir uma inspeção para outro usuário.' });
    }
    const [operators] = await pool.execute(
      `SELECT u.id_usuario FROM usuario u
       INNER JOIN usuario_unidade uu ON uu.id_usuario = u.id_usuario
       WHERE u.id_usuario = ? AND u.id_empresa = ? AND uu.id_unidade = ?
         AND u.perfil = 'Operador' AND u.status = 'Ativo'`,
      [idResponsavel, req.session.user.id_empresa, inspection.id_unidade]
    );
    if (!operators.length) return res.status(400).json({ erro: 'O operador selecionado precisa estar ativo e associado à unidade do alerta.' });
    const normalizedDate = dataInspecao.length === 16 ? `${dataInspecao}:00` : dataInspecao;
    await pool.execute(
      `UPDATE inspecao SET id_usuario_responsavel = ?, data_inspecao = ?, descricao = ?, resultado = ?, status = ?, problema_identificado = ?, problema_resolvido = ?
       WHERE id_inspecao = ?`,
      [idResponsavel, normalizedDate, descricao, resultado || null, status, problemaIdentificado, problemaResolvido, id]
    );
    res.json({ mensagem: 'Inspeção atualizada.' });
  } catch (error) { next(error); }
});

// Edição e exclusão dos cadastros: operações administrativas sempre limitadas à empresa da sessão.
app.put('/api/unidades/:id', requireAdmin, requirePasswordConfirmation, async (req, res, next) => {
  const id = Number(req.params.id);
  const nome = String(req.body.nome_unidade || '').trim();
  const status = String(req.body.status || 'Ativa');
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erro: 'Unidade inválida.' });
  if (!nome) return res.status(400).json({ erro: 'Informe o nome da unidade.' });
  const erroEndereco = validarEndereco(req.body);
  if (erroEndereco) return res.status(400).json({ erro: erroEndereco });
  if (!['Ativa', 'Inativa', 'Bloqueada'].includes(status)) return res.status(400).json({ erro: 'Status de unidade inválido.' });
  try {
    const [exists] = await pool.execute('SELECT id_unidade FROM unidade WHERE id_unidade = ? AND id_empresa = ?', [id, req.session.user.id_empresa]);
    if (!exists.length) return res.status(404).json({ erro: 'Unidade não encontrada nesta empresa.' });
    await pool.execute(
      `UPDATE unidade SET nome_unidade = ?, logradouro = ?, numero = ?, complemento = ?, bairro = ?, cidade = ?, uf = ?, cep = ?, descricao = ?, status = ?
       WHERE id_unidade = ? AND id_empresa = ?`,
      [nome, ...normalizarEndereco(req.body), String(req.body.descricao || '').trim() || null, status, id, req.session.user.id_empresa]
    );
    res.json({ mensagem: 'Unidade atualizada.' });
  } catch (error) { next(error); }
});

app.delete('/api/unidades/:id', requireAdmin, requirePasswordConfirmation, async (req, res, next) => {
  try {
    const [result] = await pool.execute('DELETE FROM unidade WHERE id_unidade = ? AND id_empresa = ?', [Number(req.params.id), req.session.user.id_empresa]);
    if (!result.affectedRows) return res.status(404).json({ erro: 'Unidade não encontrada nesta empresa.' });
    res.json({ mensagem: 'Unidade excluída.' });
  } catch (error) { next(error); }
});

app.put('/api/usuarios/:id', requireAdmin, requirePasswordConfirmation, async (req, res, next) => {
  const id = Number(req.params.id);
  const nome = String(req.body.nome || '').trim().normalize('NFC');
  const email = normalizarEmail(req.body.email);
  const perfil = String(req.body.perfil || 'Operador');
  const status = String(req.body.status || 'Ativo');
  const senha = String(req.body.senha || '');
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erro: 'Usuário inválido.' });
  if (!nomePessoaValido(nome) || !email.includes('@')) return res.status(400).json({ erro: 'Informe um nome válido (somente letras e espaços) e um e-mail válido.' });
  if (!PERFIS.includes(perfil)) return res.status(400).json({ erro: 'Perfil inválido.' });
  if (!['Ativo', 'Inativo', 'Bloqueado'].includes(status)) return res.status(400).json({ erro: 'Status inválido.' });
  if (senha && senha.length < 8) return res.status(400).json({ erro: 'A nova senha deve ter pelo menos 8 caracteres.' });
  if (id === Number(req.session.user.id_usuario) && perfil !== ADMIN) return res.status(400).json({ erro: 'Não é possível remover o próprio perfil de administrador.' });
  try {
    const [users] = await pool.execute('SELECT id_usuario FROM usuario WHERE id_usuario = ? AND id_empresa = ?', [id, req.session.user.id_empresa]);
    if (!users.length) return res.status(404).json({ erro: 'Usuário não encontrado nesta empresa.' });
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      if (Array.isArray(req.body.unidades)) {
        const unitIds = [...new Set(req.body.unidades.map(Number).filter(Number.isInteger))];
        if (!unitIds.length) {
          await connection.rollback();
          return res.status(400).json({ erro: 'Associe o usuário a pelo menos uma unidade.' });
        }
        const placeholders = unitIds.map(() => '?').join(',');
        const [validUnits] = await connection.execute(
          `SELECT id_unidade FROM unidade WHERE id_empresa = ? AND id_unidade IN (${placeholders})`,
          [req.session.user.id_empresa, ...unitIds]
        );
        if (validUnits.length !== unitIds.length) {
          await connection.rollback();
          return res.status(400).json({ erro: 'Uma ou mais unidades não pertencem à sua empresa.' });
        }
        await connection.execute('DELETE FROM usuario_unidade WHERE id_usuario = ?', [id]);
        for (const unitId of unitIds) {
          await connection.execute('INSERT INTO usuario_unidade (id_usuario, id_unidade) VALUES (?, ?)', [id, unitId]);
        }
      }
      if (senha) {
        const hash = await bcrypt.hash(senha, 10);
        await connection.execute('UPDATE usuario SET nome = ?, email = ?, perfil = ?, status = ?, senha_hash = ? WHERE id_usuario = ? AND id_empresa = ?',
          [nome, email, perfil, status, hash, id, req.session.user.id_empresa]);
      } else {
        await connection.execute('UPDATE usuario SET nome = ?, email = ?, perfil = ?, status = ? WHERE id_usuario = ? AND id_empresa = ?',
          [nome, email, perfil, status, id, req.session.user.id_empresa]);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.json({ mensagem: 'Usuário atualizado.' });
  } catch (error) { next(error); }
});

app.delete('/api/usuarios/:id', requireAdmin, requirePasswordConfirmation, async (req, res, next) => {
  const id = Number(req.params.id);
  if (id === Number(req.session.user.id_usuario)) return res.status(400).json({ erro: 'Você não pode excluir a própria conta enquanto está conectado.' });
  try {
    const [result] = await pool.execute('DELETE FROM usuario WHERE id_usuario = ? AND id_empresa = ?', [id, req.session.user.id_empresa]);
    if (!result.affectedRows) return res.status(404).json({ erro: 'Usuário não encontrado nesta empresa.' });
    res.json({ mensagem: 'Usuário excluído.' });
  } catch (error) { next(error); }
});

app.put('/api/hidrometros/:id', requireAdmin, async (req, res, next) => {
  const id = Number(req.params.id);
  const idUnidade = Number(req.body.id_unidade);
  const status = String(req.body.status || 'Ativo');
  const nomeHidrometro = String(req.body.nome_hidrometro || '').trim();
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(idUnidade) || idUnidade <= 0) return res.status(400).json({ erro: 'Hidrômetro ou unidade inválida.' });
  if (!nomeHidrometro) return res.status(400).json({ erro: 'Informe um nome para identificar o hidrômetro.' });
  if (!['Ativo', 'Inativo', 'Falha', 'Manutencao'].includes(status)) return res.status(400).json({ erro: 'Status de hidrômetro inválido.' });
  try {
    const [units] = await pool.execute('SELECT id_unidade FROM unidade WHERE id_unidade = ? AND id_empresa = ?', [idUnidade, req.session.user.id_empresa]);
    if (!units.length) return res.status(400).json({ erro: 'A unidade selecionada não pertence à sua empresa.' });
    const [exists] = await pool.execute(
      `SELECT h.id_hidrometro FROM hidrometro h INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE h.id_hidrometro = ? AND un.id_empresa = ?`, [id, req.session.user.id_empresa]);
    if (!exists.length) return res.status(404).json({ erro: 'Hidrômetro não encontrado nesta empresa.' });
    await pool.execute(
      `UPDATE hidrometro SET id_unidade = ?, nome_hidrometro = ?, status = ?
       WHERE id_hidrometro = ?`,
      [idUnidade, nomeHidrometro, status, id]
    );
    res.json({ mensagem: 'Hidrômetro atualizado.' });
  } catch (error) { next(error); }
});

app.delete('/api/hidrometros/:id', requireAdmin, async (req, res, next) => {
  try {
    const [result] = await pool.execute(
      `DELETE h FROM hidrometro h INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE h.id_hidrometro = ? AND un.id_empresa = ?`,
      [Number(req.params.id), req.session.user.id_empresa]
    );
    if (!result.affectedRows) return res.status(404).json({ erro: 'Hidrômetro não encontrado nesta empresa.' });
    res.json({ mensagem: 'Hidrômetro excluído.' });
  } catch (error) { next(error); }
});

app.put('/api/registro-consumo/:id', requireAdmin, async (req, res, next) => {
  const id = Number(req.params.id);
  const leitura = Number(req.body.leitura_total_m3);
  const consumo = Number(req.body.consumo_periodo_m3);
  const dataHora = String(req.body.data_hora_leitura || '').trim().replace('T', ' ');
  if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(leitura) || leitura < 0 || !Number.isFinite(consumo) || consumo < 0 || !dataHora) {
    return res.status(400).json({ erro: 'Informe uma data e valores de leitura/consumo válidos.' });
  }
  try {
    const [exists] = await pool.execute(
      `SELECT r.id_registro FROM registro_consumo r INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade WHERE r.id_registro = ? AND un.id_empresa = ?`,
      [id, req.session.user.id_empresa]);
    if (!exists.length) return res.status(404).json({ erro: 'Registro não encontrado nesta empresa.' });
    await pool.execute(
      `UPDATE registro_consumo r INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       SET r.data_hora_leitura = ?, r.leitura_total_m3 = ?, r.consumo_periodo_m3 = ?
       WHERE r.id_registro = ? AND un.id_empresa = ?`,
      [dataHora.length === 16 ? `${dataHora}:00` : dataHora, leitura, consumo, id, req.session.user.id_empresa]
    );
    res.json({ mensagem: 'Registro de consumo atualizado.' });
  } catch (error) { next(error); }
});

app.delete('/api/registro-consumo/:id', requireAdmin, async (req, res, next) => {
  try {
    const [result] = await pool.execute(
      `DELETE r FROM registro_consumo r INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE r.id_registro = ? AND un.id_empresa = ?`,
      [Number(req.params.id), req.session.user.id_empresa]
    );
    if (!result.affectedRows) return res.status(404).json({ erro: 'Registro de consumo não encontrado nesta empresa.' });
    res.json({ mensagem: 'Registro de consumo excluído.' });
  } catch (error) { next(error); }
});

app.put('/api/metas/:id', requireCaseManager, requirePasswordConfirmation, async (req, res, next) => {
  const id = Number(req.params.id);
  const limite = Number(req.body.limite_consumo_m3);
  const descricao = String(req.body.descricao || '').trim();
  const status = String(req.body.status || 'Ativa');
  if (!Number.isFinite(limite) || limite <= 0) return res.status(400).json({ erro: 'O limite deve ser maior que zero.' });
  if (!['Ativa', 'Encerrada', 'Cancelada'].includes(status)) return res.status(400).json({ erro: 'Status de meta inválido.' });
  try {
    const scope = unitScope(req, 'un');
    const [exists] = await pool.execute(`SELECT m.id_meta, m.id_unidade FROM meta_consumo m INNER JOIN unidade un ON un.id_unidade = m.id_unidade WHERE m.id_meta = ? AND ${scope.sql}`, [id, ...scope.params]);
    if (!exists.length) return res.status(404).json({ erro: 'Meta não encontrada nesta empresa.' });
    await pool.execute(
      `UPDATE meta_consumo SET limite_consumo_m3 = ?, descricao = ?, status = ? WHERE id_meta = ?`,
      [limite, descricao || null, status, id]
    );
    let alertasCriados = 0;
    if (status === 'Ativa') alertasCriados = await verificarMetasExcedidas(req.session.user.id_empresa, exists[0].id_unidade);
    res.json({ mensagem: 'Meta atualizada.', alertasGerados: alertasCriados });
  } catch (error) { next(error); }
});

app.delete('/api/metas/:id', requireCaseManager, requirePasswordConfirmation, async (req, res, next) => {
  try {
    const scope = unitScope(req, 'un');
    const [result] = await pool.execute(`DELETE m FROM meta_consumo m INNER JOIN unidade un ON un.id_unidade = m.id_unidade WHERE m.id_meta = ? AND ${scope.sql}`, [Number(req.params.id), ...scope.params]);
    if (!result.affectedRows) return res.status(404).json({ erro: 'Meta não encontrada nesta empresa.' });
    res.json({ mensagem: 'Meta excluída.' });
  } catch (error) { next(error); }
});

// Alertas guardam apenas o evento de consumo; atribuição e andamento ficam na inspeção.
app.put('/api/alertas/:id', requireCaseManager, async (req, res, next) => {
  const id = Number(req.params.id);
  const tipo = String(req.body.tipo_alerta || '').trim();
  const descricao = String(req.body.descricao || '').trim();
  const nivel = String(req.body.nivel || 'Medio');
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erro: 'Alerta inválido.' });
  if (!tipo || tipo.length > 50) return res.status(400).json({ erro: 'Informe um tipo de alerta de até 50 caracteres.' });
  if (!['Baixo', 'Medio', 'Alto', 'Critico'].includes(nivel)) return res.status(400).json({ erro: 'Nível inválido.' });
  try {
    const scope = unitScope(req, 'un');
    const [exists] = await pool.execute(
      `SELECT a.id_alerta FROM alerta a
       INNER JOIN registro_consumo r ON r.id_registro = a.id_registro
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE a.id_alerta = ? AND ${scope.sql}`,
      [id, ...scope.params]
    );
    if (!exists.length) return res.status(404).json({ erro: 'Alerta não encontrado nas unidades acessíveis.' });
    await pool.execute(
      `UPDATE alerta a
       INNER JOIN registro_consumo r ON r.id_registro = a.id_registro
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       SET a.tipo_alerta = ?, a.descricao = ?, a.nivel = ?
       WHERE a.id_alerta = ? AND ${scope.sql}`,
      [tipo, descricao || null, nivel, id, ...scope.params]
    );
    res.json({ mensagem: 'Alerta atualizado.' });
  } catch (error) { next(error); }
});

app.delete('/api/alertas/:id', requireCaseManager, async (req, res, next) => {
  try {
    const scope = unitScope(req, 'un');
    const [result] = await pool.execute(
      `DELETE a FROM alerta a INNER JOIN registro_consumo r ON r.id_registro = a.id_registro
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       INNER JOIN unidade un ON un.id_unidade = h.id_unidade
       WHERE a.id_alerta = ? AND ${scope.sql}`,
      [Number(req.params.id), ...scope.params]
    );
    if (!result.affectedRows) return res.status(404).json({ erro: 'Alerta não encontrado nas unidades acessíveis.' });
    res.json({ mensagem: 'Alerta excluído.' });
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ erro: 'Este alerta possui inspeções vinculadas e não pode ser excluído.' });
    }
    next(error);
  }
});

app.get('/api/simulador/estado', requireCaseManager, async (req, res, next) => {
  try {
    const companyId = Number(req.session.user.id_empresa);
    await pool.execute("INSERT IGNORE INTO estado_simulador (id_empresa, unidades_json) VALUES (?, 'null')", [companyId]);
    await pool.execute('UPDATE estado_simulador SET ultimo_sinal = NOW() WHERE id_empresa = ? AND ativo = 1', [companyId]);
    const [rows] = await pool.execute(`SELECT ativo, acelerado, unidades_json, ultima_execucao,
      ultimo_resultado,
      CASE WHEN ativo = 1 AND (ultimo_sinal IS NULL OR ultimo_sinal < DATE_SUB(NOW(), INTERVAL 180 SECOND)) THEN 0 ELSE ativo END AS ativo_atual
      FROM estado_simulador WHERE id_empresa = ? LIMIT 1`, [companyId]);
    const row = rows[0] || {};
    let unidades = null;
    let ultimoResultado = {};
    try {
      const parsed = JSON.parse(String(row.unidades_json || 'null'));
      unidades = Array.isArray(parsed) ? parsed : null;
    } catch (_) { unidades = null; }
    try { ultimoResultado = JSON.parse(String(row.ultimo_resultado || '{}')); } catch (_) { ultimoResultado = {}; }
    res.json({ estado: {
      ativo: Number(row.ativo_atual || 0) === 1,
      acelerado: Number(row.acelerado || 0) === 1,
      unidades,
      ultima_execucao: row.ultima_execucao || null,
      ultimo_resultado: ultimoResultado
    } });
  } catch (error) { next(error); }
});

app.post('/api/simulador/estado', requireCaseManager, async (req, res, next) => {
  try {
    const ativo = req.body.ativo === true;
    const acelerado = req.body.acelerado === true;
    const companyId = Number(req.session.user.id_empresa);
    let unitIds = null;

    if (req.session.user.perfil === 'Gestor') {
      unitIds = [...new Set((Array.isArray(req.body.unidades) ? req.body.unidades : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
      if (ativo && !unitIds.length) return res.status(400).json({ erro: 'Selecione pelo menos uma unidade para simular.' });
      if (unitIds.length) {
        const placeholders = unitIds.map(() => '?').join(',');
        const scope = unitScope(req, 'un');
        const [accessible] = await pool.execute(
          `SELECT un.id_unidade FROM unidade un WHERE un.id_unidade IN (${placeholders}) AND ${scope.sql}`,
          [...unitIds, ...scope.params]
        );
        if (accessible.length !== unitIds.length) return res.status(403).json({ erro: 'A simulação só pode ser executada nas unidades associadas ao seu usuário.' });
      }
    }

    const unidadesJson = JSON.stringify(unitIds);
    await pool.execute(`INSERT INTO estado_simulador
      (id_empresa, ativo, acelerado, unidades_json, ultimo_sinal, proxima_execucao)
      VALUES (?, ?, ?, ?, IF(? = 1, NOW(), NULL), IF(? = 1, NOW(), NULL))
      ON DUPLICATE KEY UPDATE
        ativo = VALUES(ativo), acelerado = VALUES(acelerado), unidades_json = VALUES(unidades_json),
        ultimo_sinal = IF(VALUES(ativo) = 1, NOW(), NULL),
        proxima_execucao = IF(VALUES(ativo) = 1, NOW(), NULL),
        atualizado_em = NOW()`,
    [companyId, ativo ? 1 : 0, acelerado ? 1 : 0, unidadesJson, ativo ? 1 : 0, ativo ? 1 : 0]);

    res.json({ mensagem: ativo ? 'Simulação ativada para a empresa.' : 'Simulação pausada para a empresa.', estado: { ativo, acelerado, unidades: unitIds } });
  } catch (error) { next(error); }
});

app.post('/api/simulador/executar', requireCaseManager, async (req, res, next) => {
  try {
    let unitIds = null;
    if (req.session.user.perfil === 'Gestor') {
      unitIds = [...new Set((Array.isArray(req.body.unidades) ? req.body.unidades : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
      if (!unitIds.length) return res.status(400).json({ erro: 'Selecione pelo menos uma unidade para simular.' });
      const placeholders = unitIds.map(() => '?').join(',');
      const scope = unitScope(req, 'un');
      const [accessible] = await pool.execute(
        `SELECT un.id_unidade FROM unidade un WHERE un.id_unidade IN (${placeholders}) AND ${scope.sql}`,
        [...unitIds, ...scope.params]
      );
      if (accessible.length !== unitIds.length) return res.status(403).json({ erro: 'A simulação só pode ser executada nas unidades associadas ao seu usuário.' });
    }
    const rows = await simularConsumo(req.session.user.id_empresa, { acelerado: req.body.acelerado === true, unitIds });
    const alertasPico = rows.filter((row) => row.id_alerta).length;
    let alertasMeta = 0;
    if (unitIds) {
      for (const unitId of unitIds) alertasMeta += await verificarMetasExcedidas(req.session.user.id_empresa, unitId);
    } else {
      alertasMeta = await verificarMetasExcedidas(req.session.user.id_empresa);
    }
    const registroIds = rows.map((row) => Number(row.id_registro)).filter(Number.isInteger);
    let novosAlertas = [];
    if (registroIds.length) {
      const [alertRows] = await pool.execute(
        `SELECT a.id_alerta, a.tipo_alerta, a.descricao, a.id_registro, h.id_unidade, un.nome_unidade
         FROM alerta a
         INNER JOIN registro_consumo r ON r.id_registro = a.id_registro
         INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
         INNER JOIN unidade un ON un.id_unidade = h.id_unidade
         WHERE a.id_registro IN (${registroIds.map(() => '?').join(',')})`,
        registroIds
      );
      novosAlertas = alertRows;
    }
    const alertasGerados = alertasPico + alertasMeta;
    const mensagensAlerta = [];
    if (alertasMeta) mensagensAlerta.push(`${alertasMeta} alerta(s) preventivo(s) ou de meta excedida`);
    if (alertasPico) mensagensAlerta.push(`${alertasPico} alerta(s) de pico de consumo — risco alto`);
    const mensagem = mensagensAlerta.length
      ? `${mensagensAlerta.join('. ')}.`
      : (rows.length ? `${rows.length} nova(s) leitura(s) registrada(s).` : 'Nenhum hidrômetro ativo foi encontrado nesta empresa.');
    res.json({
      mensagem,
      quantidade: rows.length,
      alertasGerados,
      alertasMeta,
      novosAlertas,
      leituras: rows
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', api: 'online', database: 'online' });
  } catch (error) {
    res.status(503).json({
      status: 'degraded',
      api: 'online',
      database: 'offline',
      erro: databaseErrorMessage(error)
    });
  }
});

// Serve a interface depois das rotas da API.
app.use(express.static(require('path').join(__dirname, 'public')));
app.get('*', (req, res) => res.sendFile(require('path').join(__dirname, 'public', 'index.html')));

app.use('/api', (error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  if (error.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ erro: 'Já existe um registro com esse e-mail, CNPJ, nome ou identificador.' });
  }
  if (error.code === 'ER_NO_REFERENCED_ROW_2' || error.code === 'ER_ROW_IS_REFERENCED_2') {
    return res.status(400).json({ erro: 'Não é possível concluir a operação porque este registro está relacionado a outros dados. Exclua ou altere primeiro os registros dependentes.' });
  }
  if (DATABASE_CONNECTION_CODES.has(error.code)) {
    return res.status(503).json({ erro: databaseErrorMessage(error) });
  }
  res.status(500).json({ erro: 'Ocorreu um erro inesperado no servidor.' });
});

async function verifyDatabaseConnection() {
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.ping();
    console.log('Conexão com MySQL estabelecida.');
  } catch (error) {
    console.error('[MySQL indisponível] ' + databaseErrorMessage(error));
    console.error('Código de erro: ' + (error.code || 'desconhecido'));
  } finally {
    connection?.release();
  }
}

async function start() {
  try {
    await sessionStore.onReady();
    console.log('Armazenamento persistente de sessões preparado no banco de dados.');
    await ensureSimulatorStateTable();
    console.log('Estado compartilhado do simulador preparado no banco de dados.');
  } catch (error) {
    console.error('[Inicialização] Não foi possível preparar as tabelas de sessão e do simulador no banco de dados.');
    console.error(error.message);
    await pool.end().catch(() => {});
    process.exitCode = 1;
    return;
  }

  iniciarWorkerSimulador();
  const server = app.listen(PORT, () => {
    console.log('Aqualyse disponível na porta ' + PORT);
    verifyDatabaseConnection();
  });
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error('A porta ' + PORT + ' já está em uso. Feche a outra instância da Aqualyse ou altere PORT no arquivo .env.');
    } else {
      console.error('Não foi possível iniciar o servidor Aqualyse:', error.message);
    }
    process.exitCode = 1;
  });
}

start();
