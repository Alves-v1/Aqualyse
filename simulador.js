const pool = require('./db');

function formatDateTime(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

// Cada leitura simulada representa este intervalo de medição, em minutos.
const INTERVALO_LEITURA_MIN = 10;
// Consumo diário de referência usado somente quando o hidrômetro ainda não
// possui histórico positivo (empresa/unidade recém-cadastrada ou leituras zeradas).
const CONSUMO_DIARIO_INICIAL_M3 = 35;

function median(values) {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Ruído aproximadamente normal (média 0, desvio ~1) pela soma de uniformes.
function gaussianish() {
  return (Math.random() + Math.random() + Math.random() + Math.random() - 2) / 0.577;
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

/**
 * Gera uma leitura fictícia de hidrômetro para demonstração.
 * companyId informado: gera leituras somente para uma empresa.
 * companyId omitido: o script de terminal gera leituras para todas as empresas.
 */
async function simularConsumo(companyId = null, options = {}) {
  const accelerated = options.acelerado === true;
const demonstrationVariationChance = 0.015 * (accelerated ? 0.2 : 1);
  const unitIds = Array.isArray(options.unitIds)
    ? [...new Set(options.unitIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))]
    : null;
  let sql = `
    SELECT h.id_hidrometro, h.id_unidade, h.numero_serie, u.id_empresa,
           COALESCE(c.percentual_aumento_habitual, 20.00) AS percentual_aumento_habitual
    FROM hidrometro h
    INNER JOIN unidade u ON u.id_unidade = h.id_unidade
    LEFT JOIN configuracao_unidade c ON c.id_unidade = h.id_unidade
    WHERE h.status = 'Ativo'
  `;
  const params = [];

  if (companyId !== null) {
    sql += ' AND u.id_empresa = ?';
    params.push(companyId);
  }
  if (unitIds) {
    if (!unitIds.length) return [];
    sql += ` AND h.id_unidade IN (${unitIds.map(() => '?').join(',')})`;
    params.push(...unitIds);
  }
  sql += ' ORDER BY h.id_hidrometro';

  const [meters] = await pool.execute(sql, params);
  const inserted = [];
  const unitReadingCounts = new Map();

  for (const meter of meters) {
    if (!unitReadingCounts.has(meter.id_unidade)) {
      const [countRows] = await pool.execute(
        `SELECT COUNT(*) AS total
         FROM registro_consumo r
         INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
         WHERE h.id_unidade = ?
           AND r.id_externo REGEXP '^SIM-[0-9]+-[0-9]{13}-[0-9]+$'`,
        [meter.id_unidade]
      );
      unitReadingCounts.set(meter.id_unidade, Number(countRows[0]?.total || 0));
    }
    const nextUnitReadingNumber = unitReadingCounts.get(meter.id_unidade) + 1;
    const [lastRows] = await pool.execute(
      `SELECT data_hora_leitura, leitura_total_m3
       FROM registro_consumo
       WHERE id_hidrometro = ?
       ORDER BY data_hora_leitura DESC, id_registro DESC
       LIMIT 1`,
      [meter.id_hidrometro]
    );

    const [history] = await pool.execute(
      `SELECT data_hora_leitura, consumo_periodo_m3
       FROM registro_consumo
       WHERE id_hidrometro = ?
         AND (id_externo IS NULL OR id_externo NOT REGEXP '^SIM-[0-9]+-[0-9]{13}-[0-9]+$')
       ORDER BY data_hora_leitura DESC
       LIMIT 7`,
      [meter.id_hidrometro]
    );

    const [recentSimulated] = await pool.execute(
      `SELECT consumo_periodo_m3
       FROM registro_consumo
       WHERE id_hidrometro = ? AND id_externo REGEXP '^SIM-[0-9]+-[0-9]{13}-[0-9]+$'
       ORDER BY data_hora_leitura DESC, id_registro DESC
       LIMIT 6`,
      [meter.id_hidrometro]
    );

    // Leituras zeradas não representam uma média útil para iniciar a simulação.
    // Quando não existe histórico positivo, usa uma referência inicial para que
    // hidrômetros novos também gerem a primeira leitura normalmente.
    const validHistoryValues = history
      .map((row) => Number(row.consumo_periodo_m3))
      .filter((value) => Number.isFinite(value) && value > 0);
    const average = validHistoryValues.length
      ? validHistoryValues.reduce((sum, value) => sum + value, 0) / validHistoryValues.length
      : CONSUMO_DIARIO_INICIAL_M3;

    // Cada leitura representa um intervalo curto de medição (INTERVALO_LEITURA_MIN minutos).
    // O consumo-alvo vem da média diária histórica, ajustada pela hora do dia.
    const now = new Date();
    const hour = now.getHours();
    const hourFactor = hour >= 7 && hour < 19 ? 1.25 : (hour >= 0 && hour < 5 ? 0.6 : 0.9);
    const target = Math.max((average / (24 * 60)) * INTERVALO_LEITURA_MIN, 0.01) * hourFactor;

    // Valores recentes da simulação (do mais novo para o mais antigo).
    const recentValues = recentSimulated.map((row) => Number(row.consumo_periodo_m3)).filter((v) => Number.isFinite(v) && v > 0);
    const lastValue = recentValues.length ? recentValues[0] : null;
    // Ignora leituras antigas fora da escala atual (ex.: dados de versões anteriores do simulador).
    const prev = lastValue !== null && lastValue >= target * 0.4 && lastValue <= target * 2.2 ? lastValue : target;
    const reference = recentValues.length >= 3 ? median(recentValues) : target;
    const recentAverage = reference;
    const configuredIncrease = Number(meter.percentual_aumento_habitual ?? 20);
    const increaseLimit = recentAverage * (1 + configuredIncrease / 100);

    // Caminhada aleatória com retorno à média: cada leitura é próxima da anterior,
    // mas sempre diferente, acompanhando suavemente a mudança de horário.
    let consumption = prev + 0.2 * (target - prev) + target * 0.13 * gaussianish();
    consumption = Math.min(Math.max(consumption, target * 0.6), target * 1.5);

    // Pico: somente evento deliberado e raro, bem acima da referência recente.
    // Variações demonstrativas podem ocorrer, mas só viram alerta se excederem
    // o limite definido pelo Gestor para esta unidade.
    const isDemonstrationVariation = Math.random() < demonstrationVariationChance;
    if (isDemonstrationVariation) consumption = Math.max(reference, target) * (1.5 + Math.random() * 1.5);
    else consumption = Math.min(consumption, Math.max(0.001, increaseLimit - 0.001));
    consumption = Math.max(0.001, round3(consumption));
    const isSpike = consumption >= increaseLimit;
    const normalBase = target;

    const previousTotalValue = lastRows.length ? Number(lastRows[0].leitura_total_m3) : 0;
    const previousTotal = Number.isFinite(previousTotalValue) && previousTotalValue > 0 ? previousTotalValue : 0;
    let readingDate = new Date();
    if (lastRows.length) {
      // Evita conflito com a chave única hidrômetro + data/hora ao clicar várias vezes.
      const previousDate = new Date(lastRows[0].data_hora_leitura);
      if (!Number.isNaN(previousDate.getTime()) && readingDate <= previousDate) {
        readingDate = new Date(previousDate.getTime() + 1000);
      }
    }
    const timestamp = formatDateTime(readingDate);
    const totalReading = round3(previousTotal + consumption);
    const externalId = `SIM-${meter.id_hidrometro}-${Date.now()}-${Math.floor(Math.random() * 1000000)}`;

    const [result] = await pool.execute(
      `INSERT INTO registro_consumo
       (id_hidrometro, data_hora_leitura, leitura_total_m3, consumo_periodo_m3, id_externo)
       VALUES (?, ?, ?, ?, ?)`,
      [meter.id_hidrometro, timestamp, totalReading, consumption, externalId]
    );
    unitReadingCounts.set(meter.id_unidade, nextUnitReadingNumber);

    let alertaGerado = null;
    if (isSpike) {
      const [lastSpike] = await pool.execute(
        `SELECT a.data_hora FROM alerta a
         INNER JOIN registro_consumo ar ON ar.id_registro = a.id_registro
         WHERE ar.id_hidrometro = ? AND a.tipo_alerta = 'Pico de consumo'
         ORDER BY a.data_hora DESC, a.id_alerta DESC LIMIT 1`,
        [meter.id_hidrometro]
      );
      const [normalAfterSpike] = lastSpike.length ? await pool.execute(
        `SELECT r.id_registro FROM registro_consumo r
         WHERE r.id_hidrometro = ? AND r.data_hora_leitura > ?
           AND r.consumo_periodo_m3 < ? ORDER BY r.data_hora_leitura DESC LIMIT 1`,
        [meter.id_hidrometro, lastSpike[0].data_hora, increaseLimit]
      ) : [[]];
      // Um episódio permanece aberto até surgir uma leitura abaixo do limite.
      if (lastSpike.length && !normalAfterSpike.length) {
        inserted.push({ id_registro: result.insertId, id_hidrometro: meter.id_hidrometro, id_unidade: meter.id_unidade, numero_serie: meter.numero_serie, data_hora_leitura: timestamp, leitura_total_m3: totalReading, consumo_periodo_m3: consumption, possivel_pico: true, id_alerta: null, nivel_alerta: null });
        continue;
      }
      // Pico de consumo é sempre risco Alto; ultrapassar a meta mensal é que vira Crítico.
      const nivel = 'Alto';
      const hypotheses = ['Possível vazamento em uma tubulação', 'Suspeita de torneira com vazamento contínuo', 'Possível problema em uma conexão hidráulica', 'Equipamento possivelmente utilizando água acima do padrão esperado', 'Possível vazamento próximo à área de lavagem', 'Possível vazamento em uma instalação sanitária'];
      const hypothesis = hypotheses[Math.floor(Math.random() * hypotheses.length)];
      const descricao = `${hypothesis}. Hidrômetro ${meter.numero_serie}: ${consumption.toFixed(3).replace('.', ',')} m³; habitual ${round3(recentAverage || normalBase).toFixed(3).replace('.', ',')} m³; aumento ${Math.round((consumption / Math.max(recentAverage, 0.001) - 1) * 100)}%; limite ${configuredIncrease}%.`;
      const [alertResult] = await pool.execute(
        `INSERT INTO alerta (id_registro, id_meta, tipo_alerta, descricao, data_hora, nivel)
         VALUES (?, NULL, 'Pico de consumo', ?, ?, ?)`,
        [result.insertId, descricao, timestamp, nivel]
      );
      alertaGerado = { id_alerta: alertResult.insertId, nivel };

    }

    inserted.push({
      id_registro: result.insertId,
      id_hidrometro: meter.id_hidrometro,
      id_unidade: meter.id_unidade,
      numero_serie: meter.numero_serie,
      data_hora_leitura: timestamp,
      leitura_total_m3: totalReading,
      consumo_periodo_m3: consumption,
      possivel_pico: isSpike,
      id_alerta: alertaGerado ? alertaGerado.id_alerta : null,
      nivel_alerta: alertaGerado ? alertaGerado.nivel : null
    });
  }

  return inserted;
}

/**
 * Gera um alerta preventivo no percentual definido pela unidade e outro
 * quando o consumo ultrapassa a meta, sempre no máximo uma vez por meta.
 */
async function verificarMetasExcedidas(companyId = null, unitId = null) {
  let sql = `
    SELECT m.id_meta, m.id_unidade, m.periodo_inicio, m.periodo_fim,
           m.limite_consumo_m3, un.nome_unidade, un.id_empresa,
           COALESCE(c.percentual_alerta_preventivo, 80.00) AS percentual_alerta_preventivo,
           COALESCE(SUM(r.consumo_periodo_m3), 0) AS consumo_real,
           MAX(r.data_hora_leitura) AS ultima_leitura
    FROM meta_consumo m
    INNER JOIN unidade un ON un.id_unidade = m.id_unidade
    LEFT JOIN configuracao_unidade c ON c.id_unidade = un.id_unidade
    LEFT JOIN hidrometro h ON h.id_unidade = un.id_unidade
    LEFT JOIN registro_consumo r
      ON r.id_hidrometro = h.id_hidrometro
      AND r.data_hora_leitura >= CONCAT(m.periodo_inicio, ' 00:00:00')
      AND r.data_hora_leitura < DATE_ADD(m.periodo_fim, INTERVAL 1 DAY)
    WHERE m.status = 'Ativa'
      AND CURRENT_DATE() BETWEEN m.periodo_inicio AND m.periodo_fim
  `;
  const params = [];
  if (companyId !== null) {
    sql += ' AND un.id_empresa = ?';
    params.push(companyId);
  }
  if (unitId !== null) {
    sql += ' AND un.id_unidade = ?';
    params.push(unitId);
  }
  sql += `
    GROUP BY m.id_meta, m.id_unidade, m.periodo_inicio, m.periodo_fim,
             m.limite_consumo_m3, un.nome_unidade, un.id_empresa, c.percentual_alerta_preventivo
    HAVING COALESCE(SUM(r.consumo_periodo_m3), 0) >= m.limite_consumo_m3 * COALESCE(c.percentual_alerta_preventivo, 80.00) / 100
       AND MAX(r.data_hora_leitura) IS NOT NULL
  `;

  const [excedidas] = await pool.execute(sql, params);
  let criados = 0;

  for (const meta of excedidas) {
    const real = Number(meta.consumo_real);
    const limite = Number(meta.limite_consumo_m3);
    const excedida = real >= limite;
    const tipo = excedida ? 'Meta mensal excedida' : 'Proximidade da meta';
    const [existentes] = await pool.execute('SELECT id_alerta FROM alerta WHERE id_meta = ? AND tipo_alerta = ? LIMIT 1', [meta.id_meta, tipo]);
    if (existentes.length) continue;

    const [leituras] = await pool.execute(
      `SELECT r.id_registro
       FROM registro_consumo r
       INNER JOIN hidrometro h ON h.id_hidrometro = r.id_hidrometro
       WHERE h.id_unidade = ?
         AND r.data_hora_leitura >= CONCAT(?, ' 00:00:00')
         AND r.data_hora_leitura < DATE_ADD(?, INTERVAL 1 DAY)
       ORDER BY r.data_hora_leitura DESC, r.id_registro DESC
       LIMIT 1`,
      [meta.id_unidade, meta.periodo_inicio, meta.periodo_fim]
    );
    if (!leituras.length) continue;

    const pct = Math.round((real / limite) * 100);
    const nivel = excedida ? 'Critico' : 'Medio';
    const descricao = excedida
      ? `A unidade ${meta.nome_unidade} consumiu ${real.toFixed(3)} m³ e ultrapassou a meta de ${limite.toFixed(3)} m³ (${pct}%). Revise as atividades recentes.`
      : `A unidade ${meta.nome_unidade} já utilizou ${pct}% da meta mensal. O alerta preventivo está configurado em ${Number(meta.percentual_alerta_preventivo)}%. Acompanhe as próximas leituras.`;

    const [alertResult] = await pool.execute(
      `INSERT INTO alerta
       (id_registro, id_meta, tipo_alerta, descricao, nivel)
       VALUES (?, ?, ?, ?, ?)`,
      [leituras[0].id_registro, meta.id_meta, tipo, descricao.slice(0, 255), nivel]
    );
    criados += 1;
  }
  return criados;
}

module.exports = { simularConsumo, verificarMetasExcedidas };
