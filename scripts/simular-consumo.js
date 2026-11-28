require('dotenv').config();
const pool = require('../db');
const { simularConsumo, verificarMetasExcedidas } = require('../simulador');

async function main() {
  try {
    const results = await simularConsumo();
    const alertas = results.filter((row) => row.id_alerta).length;
    const alertasMeta = await verificarMetasExcedidas();
    console.log(`Simulação concluída: ${results.length} leitura(s) gerada(s), ${alertas} alerta(s) de pico e ${alertasMeta} alerta(s) de meta excedida.`);
    for (const row of results) {
      const alerta = row.id_alerta ? ` | Alerta #${row.id_alerta} (${row.nivel_alerta})` : '';
      console.log(`${row.numero_serie} | ${row.data_hora_leitura} | ${row.consumo_periodo_m3} m³${alerta}`);
    }
    if (!results.length) console.log('Nenhum hidrômetro com status Ativo foi encontrado.');
  } catch (error) {
    console.error('Erro ao simular o consumo. Confira o .env e a conexão com o MySQL.');
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
