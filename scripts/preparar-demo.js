require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../db');

async function main() {
  const contas = [
    { email: 'carlos.mendes@email.com', perfil: 'Admin_Empresa', nome: 'Carlos Mendes' },
    { email: 'fernanda.lopes@email.com', perfil: 'Gestor', nome: 'Fernanda Lopes' },
    { email: 'rafael.souza@email.com', perfil: 'Operador', nome: 'Rafael Souza' }
  ];
  const senha = 'AguaDemo123!';

  try {
    const [admins] = await pool.execute(
      `SELECT id_usuario, id_empresa, perfil, senha_hash
       FROM usuario
       WHERE email = ?
       LIMIT 1`,
      [contas[0].email]
    );

    if (!admins.length) {
      console.log('Não encontrei o usuário de demonstração Carlos Mendes.');
      console.log('Se o banco estiver vazio, abra o site e use o cadastro inicial da empresa e do primeiro administrador.');
      process.exitCode = 1;
      return;
    }

    const admin = admins[0];
    if (admin.perfil !== contas[0].perfil) {
      console.log('O usuário encontrado não tem o perfil Admin_Empresa. Nenhuma alteração foi feita.');
      process.exitCode = 1;
      return;
    }

    const hash = await bcrypt.hash(senha, 10);
    let falha = false;
    console.log('Acessos de demonstração da empresa do Carlos:');

    for (const conta of contas) {
      const [rows] = conta === contas[0]
        ? [admins]
        : await pool.execute(
          `SELECT id_usuario, perfil, senha_hash
           FROM usuario
           WHERE email = ? AND id_empresa = ? AND perfil = ? AND status = 'Ativo'
           LIMIT 1`,
          [conta.email, admin.id_empresa, conta.perfil]
        );

      const user = rows[0];
      if (!user) {
        console.log(`Não encontrei ${conta.nome} (${conta.perfil}) ativo na empresa do Carlos.`);
        falha = true;
        continue;
      }

      if (!String(user.senha_hash).startsWith('HASH_EXEMPLO_')) {
        console.log(`${conta.perfil}: ${conta.email} — senha existente preservada; não foi redefinida.`);
        continue;
      }

      await pool.execute('UPDATE usuario SET senha_hash = ? WHERE id_usuario = ?', [hash, user.id_usuario]);
      console.log(`${conta.perfil}: ${conta.email} | Senha: ${senha}`);
    }

    if (falha) process.exitCode = 1;
  } catch (error) {
    console.error('Não foi possível preparar o acesso. Confira o arquivo .env e se a carga de dados foi executada.');
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
