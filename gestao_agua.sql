-- Banco acadêmico: use apenas dados sintéticos. Não insira dados reais ou sensíveis nesta carga.
-- As senhas de demonstração são substituídas por hashes bcrypt pelo script preparar-demo.
-- 1FN: endereços são armazenados em campos atômicos e cada vínculo usuário/unidade em uma linha.
-- 2FN: a tabela composta usuario_unidade contém somente as duas colunas da chave.
-- 3FN: empresa e unidade da tarefa são obtidas pelos relacionamentos existentes, sem repetir id_empresa.
drop schema gestao_agua;
create schema gestao_agua;

use gestao_agua;

create table empresa(
id_empresa int primary key auto_increment,
nome_empresa varchar(150) not null,
cnpj varchar(14) not null unique,
email_empresa varchar(200) not null unique,
telefone varchar(20) not null,
logradouro varchar(120) not null,
numero varchar(20) not null,
complemento varchar(80),
bairro varchar(80) not null,
cidade varchar(80) not null,
uf char(2) not null,
cep char(8) not null,
status varchar(20) not null default 'Ativa',
data_cadastro datetime not null default current_timestamp,
constraint chk_empresa_status check (status in ('Ativa', 'Inativa', 'Bloqueada')),
constraint chk_empresa_uf check (uf regexp '^[A-Z]{2}$'),
constraint chk_empresa_cep check (cep regexp '^[0-9]{8}$')
);

create table usuario(
id_usuario int primary key auto_increment,
id_empresa int not null, 
nome varchar(150) not null,
email varchar(200) not null unique,
senha_hash varchar(255) not null,
perfil varchar(20) not null default 'Operador',
status varchar(20) not null default 'Ativo',
data_cadastro datetime not null default current_timestamp,
constraint fk_usuario_empresa foreign key (id_empresa) 
references empresa (id_empresa) on update cascade on delete restrict,
constraint chk_usuario_perfil check (perfil in ('Admin_Empresa', 'Gestor', 'Operador')),
constraint chk_usuario_status check (status in ('Ativo', 'Inativo', 'Bloqueado'))
);

create table unidade(
id_unidade int primary key auto_increment,
id_empresa int not null,
nome_unidade varchar(100) not null,
logradouro varchar(120) not null,
numero varchar(20) not null,
complemento varchar(80),
bairro varchar(80) not null,
cidade varchar(80) not null,
uf char(2) not null,
cep char(8) not null,
descricao varchar(255),
status varchar(20) not null default 'Ativa',
data_cadastro datetime not null default current_timestamp,
constraint uq_unidade_empresa_nome unique (id_empresa, nome_unidade),
constraint fk_unidade_empresa foreign key (id_empresa) references empresa(id_empresa),
constraint chk_unidade_status check (status in ('Ativa', 'Inativa', 'Bloqueada')),
constraint chk_unidade_uf check (uf regexp '^[A-Z]{2}$'),
constraint chk_unidade_cep check (cep regexp '^[0-9]{8}$')
);

create table usuario_unidade(
id_usuario int not null,
id_unidade int not null,
primary key (id_usuario, id_unidade),
constraint fk_usu_uni_usuario foreign key (id_usuario)
references usuario(id_usuario) on update cascade on delete cascade,
constraint fk_usu_uni_unidade foreign key (id_unidade)
references unidade(id_unidade) on update cascade on delete cascade,
index ix_usuario_unidade_unidade (id_unidade, id_usuario)
);

create table hidrometro(
id_hidrometro int primary key auto_increment,
id_unidade int not null,
nome_hidrometro varchar(100) not null,
numero_serie varchar(12) not null unique,
modelo varchar(50),
identificador_externo varchar(100) unique,
data_instalacao date not null,
status varchar(20) not null default 'Ativo',
constraint fk_hidro_unidade foreign key (id_unidade) 
references unidade(id_unidade) on update cascade on delete restrict,
constraint chk_hidro_status check (status in ('Ativo', 'Inativo', 'Falha', 'Manutencao' )),
constraint chk_hidro_numero_serie check (
  numero_serie regexp '^[XYZABCDEFGJKWLMNPQRSTU][0-9]{2}[A-HJ-NP-Z]{2}[0-9]{7}$'
  and cast(substring(numero_serie, 6, 7) as unsigned) > 0
)
);

create table registro_consumo(
id_registro int primary key auto_increment,
id_hidrometro int not null,
data_hora_leitura datetime not null,
leitura_total_m3 decimal(12,3) not null, 
consumo_periodo_m3 decimal(10,3) not null,
id_externo varchar(100) unique,
constraint chk_registro_leitura check (leitura_total_m3 >= 0),
constraint chk_registro_consumo check (consumo_periodo_m3 >= 0),
constraint uq_registro_hidro_data unique (id_hidrometro, data_hora_leitura),
constraint fk_reg_hidro foreign key (id_hidrometro) 
references hidrometro(id_hidrometro) on update cascade on delete restrict
);

create table meta_consumo(
id_meta int primary key auto_increment,
id_unidade int not null,
periodo_inicio date not null,
periodo_fim date not null,
limite_consumo_m3 decimal (12,3) not null,
descricao varchar(255),
status varchar(20) not null default 'Ativa',
constraint fk_meta_unidade foreign key (id_unidade) 
references unidade(id_unidade) on update cascade on delete restrict,
constraint chk_meta_limite check (limite_consumo_m3 > 0),
constraint chk_meta_periodo check (periodo_fim >= periodo_inicio),
constraint chk_meta_status check (status in ('Ativa', 'Encerrada', 'Cancelada'))
);

create table alerta (
    id_alerta int primary key auto_increment,
    id_registro int not null,
    id_meta int,
    tipo_alerta varchar(50) not null,
    descricao varchar(255),
    data_hora datetime not null default current_timestamp,
    nivel varchar(20) not null,

    constraint fk_alerta_registro
        foreign key (id_registro)
        references registro_consumo(id_registro)
        on update cascade
        on delete restrict,

    constraint fk_alerta_meta
        foreign key (id_meta)
        references meta_consumo(id_meta)
        on update cascade
        on delete restrict,

    constraint chk_alerta_nivel
        check (nivel in ('Baixo', 'Medio', 'Alto', 'Critico'))
);

create table inspecao(
id_inspecao int primary key auto_increment,
id_alerta int not null,
id_usuario_responsavel int not null,
data_inspecao datetime not null,
descricao text not null,
resultado text,
status varchar(20) not null default 'Agendada',
problema_identificado boolean default null,
problema_resolvido boolean default null,
constraint fk_ins_alerta foreign key (id_alerta) 
references alerta(id_alerta) on update cascade on delete restrict,
constraint fk_ins_usuario foreign key (id_usuario_responsavel) 
references usuario(id_usuario) on update cascade on delete restrict,
constraint chk_ins_status check (status in ('Agendada', 'Em andamento', 'Concluida', 'Cancelada'))
);

create table tarefa(
id_tarefa int primary key auto_increment,
id_unidade int not null,
id_usuario_criador int not null,
id_usuario_responsavel int not null,
titulo varchar(120) not null,
descricao text,
resultado_esperado text not null,
prazo datetime,
status varchar(20) not null default 'Pendente',
resultado text,
data_criacao datetime not null default current_timestamp,
data_atualizacao datetime not null default current_timestamp on update current_timestamp,
constraint fk_tarefa_unidade foreign key (id_unidade) references unidade(id_unidade) on update cascade on delete restrict,
constraint fk_tarefa_criador foreign key (id_usuario_criador) references usuario(id_usuario) on update cascade on delete restrict,
constraint fk_tarefa_responsavel_unidade foreign key (id_usuario_responsavel, id_unidade) references usuario_unidade(id_usuario, id_unidade) on update cascade on delete restrict,
constraint chk_tarefa_status check (status in ('Pendente', 'Em andamento', 'Concluida', 'Cancelada')),
index ix_tarefa_responsavel_status (id_usuario_responsavel, status),
index ix_tarefa_unidade (id_unidade, status)
);

create table configuracao_unidade(
id_unidade int primary key,
percentual_alerta_preventivo decimal(5,2) not null default 80.00,
percentual_aumento_habitual decimal(5,2) not null default 20.00,
constraint fk_config_unidade foreign key (id_unidade) references unidade(id_unidade),
constraint chk_config_percentual check (percentual_alerta_preventivo > 0 and percentual_alerta_preventivo < 100),
constraint chk_config_aumento check (percentual_aumento_habitual >= 0 and percentual_aumento_habitual <= 500)
);

create table estado_simulador(
id_empresa int primary key,
ativo boolean not null default false,
acelerado boolean not null default false,
unidades_json text,
ultimo_sinal datetime,
proxima_execucao datetime,
ultima_execucao datetime,
ultima_mensagem varchar(255),
ultimo_resultado text,
atualizado_em datetime not null default current_timestamp on update current_timestamp,
index idx_estado_simulador_fila (ativo, proxima_execucao, ultimo_sinal)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

create table fornecimento_unidade(
id_fornecimento int primary key auto_increment,
id_unidade int not null,
codigo_fornecimento varchar(40) not null,
constraint uq_fornecimento_unidade_codigo unique (id_unidade, codigo_fornecimento),
constraint fk_fornecimento_unidade foreign key (id_unidade) references unidade(id_unidade)
);

create table historico_consumo(
id_historico int primary key auto_increment,
id_fornecimento int not null,
periodo_referencia date not null,
leitura_anterior_m3 decimal(12,3) not null,
leitura_atual_m3 decimal(12,3) not null,
valor_conta decimal(10,2) not null,
origem varchar(20) not null default 'Manual',
data_registro datetime not null default current_timestamp,
constraint uq_historico_fornecimento_periodo unique (id_fornecimento, periodo_referencia),
constraint fk_historico_fornecimento foreign key (id_fornecimento) references fornecimento_unidade(id_fornecimento),
constraint chk_historico_periodo check (day(periodo_referencia) = 1),
constraint chk_historico_leitura check (leitura_atual_m3 >= leitura_anterior_m3),
constraint chk_historico_valor check (valor_conta >= 0),
constraint chk_historico_origem check (origem in ('Manual', 'Importado', 'Demonstracao'))
);



-- Massa de dados fictícia - gestao_agua (MySQL 8.0.16+)
-- Rode DEPOIS do script de criação das tabelas, com as tabelas vazias.
-- Não existe mais a tabela ocorrencia: os dados de atendimento ficam em alerta.
-- Dados inventados: CNPJs, e-mails de exemplo e senhas NÃO são reais.
-- Leituras: 1 por dia, às 23:55, de 2026-09-01 a 2026-10-07 (origem simulada).

use gestao_agua;

-- 1) EMPRESA
insert into empresa (id_empresa, nome_empresa, cnpj, email_empresa, telefone, logradouro, numero, complemento, bairro, cidade, uf, cep, status, data_cadastro) values
  (1, 'Aqualimp Indústria Ltda', '11222333000181', 'contato.aqualimp@email.com', '11900000001', 'Av. das Indústrias', '1000', null, 'Vila Industrial', 'Guarulhos', 'SP', '00000001', 'Ativa', '2026-01-12 09:00:00'),
  (2, 'Rede Sabor Alimentos S.A.', '45987123000155', 'contato.redesabor@email.com', '11900000002', 'Rua das Palmeiras', '250', null, 'Centro', 'São Paulo', 'SP', '00000002', 'Ativa', '2026-02-03 10:30:00'),
  (3, 'Colégio Horizonte Educacional', '33444555000166', 'contato.colegiohorizonte@email.com', '11900000003', 'Rua do Saber', '75', null, 'Centro', 'Santo André', 'SP', '00000003', 'Ativa', '2026-03-15 14:00:00');

-- 2) USUARIO (cadastros fictícios; marcadores de senha não são credenciais utilizáveis)
insert into usuario (id_usuario, id_empresa, nome, email, senha_hash, perfil, status, data_cadastro) values
  (1, 1, 'Carlos Mendes', 'carlos.mendes@email.com', 'HASH_EXEMPLO_63ed62d78f2ded326ecc1badbd721e5ad52f045d', 'Admin_Empresa', 'Ativo', '2026-01-12 09:30:00'),
  (2, 1, 'Fernanda Lopes', 'fernanda.lopes@email.com', 'HASH_EXEMPLO_3cf408360e8b4f83deb741fc0808b8f70e5d0a04', 'Gestor', 'Ativo', '2026-01-15 11:00:00'),
  (3, 1, 'Rafael Souza', 'rafael.souza@email.com', 'HASH_EXEMPLO_6433b5a85ce95e3f2bf6e4a9dc38111315ddefdb', 'Operador', 'Ativo', '2026-01-20 08:45:00'),
  (4, 2, 'Juliana Prado', 'juliana.prado@email.com', 'HASH_EXEMPLO_88c3f1f837481da9fdbfc33845308c743089042a', 'Admin_Empresa', 'Ativo', '2026-02-03 11:00:00'),
  (5, 2, 'Marcos Teixeira', 'marcos.teixeira@email.com', 'HASH_EXEMPLO_48bc15622a2023c2515e6d43a42d5e63acb30c92', 'Gestor', 'Ativo', '2026-02-05 09:15:00'),
  (6, 2, 'Patrícia Alves', 'patricia.alves@email.com', 'HASH_EXEMPLO_06315c595473fd7335cfa9693d6f48c928bf9203', 'Operador', 'Ativo', '2026-02-10 13:20:00'),
  (7, 3, 'Roberto Dias', 'roberto.dias@email.com', 'HASH_EXEMPLO_cd83e028cef139aa0afe5cbecc2eb8d50ce349cc', 'Admin_Empresa', 'Ativo', '2026-03-15 14:30:00'),
  (8, 3, 'Camila Rocha', 'camila.rocha@email.com', 'HASH_EXEMPLO_26c28b3d3d4bb1a145b962572feafcf1758fa433', 'Gestor', 'Ativo', '2026-03-18 10:00:00'),
  (9, 3, 'Bruno Martins', 'bruno.martins@email.com', 'HASH_EXEMPLO_1483bc1f385dcd95367dc45b85cd8fc475e15b61', 'Operador', 'Inativo', '2026-03-20 15:10:00'),
  (10, 3, 'Lucas Ferreira', 'lucas.ferreira@email.com', 'HASH_EXEMPLO_792e2f44c8d343ae9a99ad2c73a7df3c', 'Operador', 'Ativo', '2026-03-22 09:20:00');

-- 3) UNIDADE
insert into unidade (id_unidade, id_empresa, nome_unidade, logradouro, numero, complemento, bairro, cidade, uf, cep, descricao, status, data_cadastro) values
  (1, 1, 'Fábrica Guarulhos', 'Av. das Indústrias', '1000', null, 'Vila Industrial', 'Guarulhos', 'SP', '00000001', 'Linha de produção principal', 'Ativa', '2026-01-12 10:00:00'),
  (2, 1, 'Centro de Distribuição Cumbica', 'Rod. Hélio Smidt', '500', null, 'Cumbica', 'Guarulhos', 'SP', '00000004', 'Armazém e lavagem de veículos', 'Ativa', '2026-01-12 10:10:00'),
  (3, 1, 'Escritório Central', 'Rua Comercial', '30', null, 'Centro', 'São Paulo', 'SP', '00000005', 'Escritório administrativo', 'Ativa', '2026-01-12 10:20:00'),
  (4, 2, 'Cozinha Industrial Norte', 'Rua das Palmeiras', '250', null, 'Centro', 'São Paulo', 'SP', '00000002', 'Produção central de refeições', 'Ativa', '2026-02-03 11:30:00'),
  (5, 2, 'Loja Shopping Anália Franco', 'Av. Regente Feijó', '1739', null, 'Vila Regente Feijó', 'São Paulo', 'SP', '00000006', 'Loja de praça de alimentação', 'Ativa', '2026-02-03 11:40:00'),
  (6, 3, 'Campus Principal', 'Rua do Saber', '75', null, 'Centro', 'Santo André', 'SP', '00000003', 'Salas de aula, laboratórios e cantina', 'Ativa', '2026-03-15 15:00:00'),
  (7, 3, 'Ginásio Esportivo', 'Rua do Saber', '120', null, 'Jardim', 'Santo André', 'SP', '00000007', 'Ginásio em reforma', 'Inativa', '2026-03-15 15:10:00'),
  (8, 1, 'Aqualimp Indústria Ltda', 'Av. das Indústrias', '1000', null, 'Vila Industrial', 'Guarulhos', 'SP', '00000001', 'Unidade principal cadastrada com a empresa', 'Ativa', '2026-01-12 10:30:00'),
  (9, 2, 'Rede Sabor Alimentos S.A.', 'Rua das Palmeiras', '250', null, 'Centro', 'São Paulo', 'SP', '00000002', 'Unidade principal cadastrada com a empresa', 'Ativa', '2026-02-03 11:50:00'),
  (10, 3, 'Colégio Horizonte Educacional', 'Rua do Saber', '75', null, 'Centro', 'Santo André', 'SP', '00000003', 'Unidade principal cadastrada com a empresa', 'Ativa', '2026-03-15 15:20:00');

-- 4) USUARIO_UNIDADE
insert into usuario_unidade (id_usuario, id_unidade) values
  (1, 1), (1, 2), (1, 3), (2, 1), (2, 2), (3, 1), (3, 2),
  (4, 4), (4, 5), (5, 4), (5, 5), (6, 4), (6, 5),
  (7, 6), (7, 7), (1, 8), (4, 9), (7, 10),
  (8, 6), (8, 7), (9, 6), (10, 6);

-- 4.1) CONFIGURACAO_UNIDADE (preferências de alerta por unidade)
insert into configuracao_unidade (id_unidade, percentual_alerta_preventivo, percentual_aumento_habitual) values
  (1, 80.00, 20.00), (2, 80.00, 20.00), (3, 80.00, 20.00),
  (4, 80.00, 20.00), (5, 80.00, 20.00), (6, 80.00, 20.00),
  (7, 80.00, 20.00), (8, 80.00, 20.00), (9, 80.00, 20.00),
  (10, 80.00, 20.00);

-- 4.2) FORNECIMENTO_UNIDADE (identificação fictícia do serviço, sem repetir em cada conta)
insert into fornecimento_unidade (id_fornecimento, id_unidade, codigo_fornecimento) values
  (1, 1, 'SIM-FORN-001'), (2, 2, 'SIM-FORN-002'), (3, 3, 'SIM-FORN-003');

-- 4.3) HISTORICO_CONSUMO (contas fictícias; média e variações são calculadas pelo sistema)
insert into historico_consumo (id_fornecimento, periodo_referencia, leitura_anterior_m3, leitura_atual_m3, valor_conta, origem) values
  (1, '2026-05-01', 10000.000, 11500.000, 13125.00, 'Demonstracao'),
  (1, '2026-06-01', 11500.000, 12970.000, 12862.50, 'Demonstracao'),
  (1, '2026-07-01', 12970.000, 14410.000, 12600.00, 'Demonstracao'),
  (1, '2026-08-01', 14410.000, 15820.000, 12337.50, 'Demonstracao'),
  (1, '2026-09-01', 15820.000, 17200.000, 12075.00, 'Demonstracao'),
  (1, '2026-10-01', 17200.000, 18550.000, 11812.50, 'Demonstracao'),
  (2, '2026-05-01', 2000.000, 2520.000, 4550.00, 'Demonstracao'),
  (2, '2026-06-01', 2520.000, 3070.000, 4812.50, 'Demonstracao'),
  (2, '2026-07-01', 3070.000, 3660.000, 5162.50, 'Demonstracao'),
  (2, '2026-08-01', 3660.000, 4280.000, 5425.00, 'Demonstracao'),
  (2, '2026-09-01', 4280.000, 4940.000, 5775.00, 'Demonstracao'),
  (2, '2026-10-01', 4940.000, 5640.000, 6125.00, 'Demonstracao'),
  (3, '2026-05-01', 5000.000, 5120.000, 1050.00, 'Demonstracao'),
  (3, '2026-06-01', 5120.000, 5236.000, 1015.00, 'Demonstracao'),
  (3, '2026-07-01', 5236.000, 5348.000, 980.00, 'Demonstracao'),
  (3, '2026-08-01', 5348.000, 5456.000, 945.00, 'Demonstracao'),
  (3, '2026-09-01', 5456.000, 5560.000, 910.00, 'Demonstracao'),
  (3, '2026-10-01', 5560.000, 5660.000, 875.00, 'Demonstracao');

-- 5) HIDROMETRO
insert into hidrometro (id_hidrometro, id_unidade, nome_hidrometro, numero_serie, modelo, identificador_externo, data_instalacao, status) values
  (1, 1, 'Hidrômetro principal', 'Y25ZZ0000001', 'HT-50 Woltman', 'SIM-HID-0001', '2025-06-10', 'Ativo'),
  (2, 1, 'Hidrômetro da produção', 'Y25ZZ0000002', 'HT-25 Multijato', 'SIM-HID-0002', '2025-06-10', 'Ativo'),
  (3, 2, 'Hidrômetro principal', 'Y25ZZ0000003', 'HT-40 Woltman', 'SIM-HID-0003', '2025-07-02', 'Ativo'),
  (4, 3, 'Hidrômetro do escritório', 'Y25YY0000001', 'AM-20 Unijato', 'SIM-HID-0004', '2025-07-15', 'Ativo'),
  (5, 4, 'Hidrômetro principal', 'Y25YY0000002', 'AM-40 Woltman', 'SIM-HID-0005', '2025-08-01', 'Ativo'),
  (6, 4, 'Hidrômetro da cozinha', 'Y25YY0000003', 'AM-25 Multijato', 'SIM-HID-0006', '2025-08-01', 'Falha'),
  (7, 5, 'Hidrômetro da loja', 'Y25YY0000004', 'AM-25 Multijato', 'SIM-HID-0007', '2025-08-20', 'Ativo'),
  (8, 6, 'Hidrômetro principal', 'Y25ZZ0000004', 'HT-40 Woltman', 'SIM-HID-0008', '2025-09-05', 'Ativo'),
  (9, 6, 'Hidrômetro do ginásio', 'Y25ZZ0000005', 'HT-20 Unijato', 'SIM-HID-0009', '2025-09-05', 'Manutencao'),
  (10, 7, 'Hidrômetro do ginásio', 'Y25ZZ0000006', 'HT-25 Multijato', 'SIM-HID-0010', '2025-09-12', 'Inativo');

-- 6) REGISTRO_CONSUMO
insert into registro_consumo (id_registro, id_hidrometro, data_hora_leitura, leitura_total_m3, consumo_periodo_m3, id_externo) values
  (1, 1, '2026-09-01 23:55:00', '5235.684', '35.684', 'SIM-0001-20260901'),
  (2, 1, '2026-09-02 23:55:00', '5273.700', '38.015', 'SIM-0001-20260902'),
  (3, 1, '2026-09-03 23:55:00', '5311.771', '38.072', 'SIM-0001-20260903'),
  (4, 1, '2026-09-04 23:55:00', '5351.960', '40.189', 'SIM-0001-20260904'),
  (5, 1, '2026-09-05 23:55:00', '5373.311', '21.350', 'SIM-0001-20260905'),
  (6, 1, '2026-09-06 23:55:00', '5395.101', '21.791', 'SIM-0001-20260906'),
  (7, 1, '2026-09-07 23:55:00', '5433.715', '38.614', 'SIM-0001-20260907'),
  (8, 1, '2026-09-08 23:55:00', '5472.059', '38.344', 'SIM-0001-20260908'),
  (9, 1, '2026-09-09 23:55:00', '5511.782', '39.723', 'SIM-0001-20260909'),
  (10, 1, '2026-09-10 23:55:00', '5550.073', '38.291', 'SIM-0001-20260910'),
  (11, 1, '2026-09-11 23:55:00', '5589.475', '39.402', 'SIM-0001-20260911'),
  (12, 1, '2026-09-12 23:55:00', '5613.253', '23.778', 'SIM-0001-20260912'),
  (13, 1, '2026-09-13 23:55:00', '5636.968', '23.716', 'SIM-0001-20260913'),
  (14, 1, '2026-09-14 23:55:00', '5675.494', '38.526', 'SIM-0001-20260914'),
  (15, 1, '2026-09-15 23:55:00', '5711.913', '36.419', 'SIM-0001-20260915'),
  (16, 1, '2026-09-16 23:55:00', '5750.608', '38.694', 'SIM-0001-20260916'),
  (17, 1, '2026-09-17 23:55:00', '5786.241', '35.633', 'SIM-0001-20260917'),
  (18, 1, '2026-09-18 23:55:00', '5826.167', '39.926', 'SIM-0001-20260918'),
  (19, 1, '2026-09-19 23:55:00', '5848.783', '22.616', 'SIM-0001-20260919'),
  (20, 1, '2026-09-20 23:55:00', '5872.731', '23.948', 'SIM-0001-20260920'),
  (21, 1, '2026-09-21 23:55:00', '5911.857', '39.126', 'SIM-0001-20260921'),
  (22, 1, '2026-09-22 23:55:00', '5950.948', '39.091', 'SIM-0001-20260922'),
  (23, 1, '2026-09-23 23:55:00', '5987.186', '36.238', 'SIM-0001-20260923'),
  (24, 1, '2026-09-24 23:55:00', '6023.675', '36.489', 'SIM-0001-20260924'),
  (25, 1, '2026-09-25 23:55:00', '6064.593', '40.918', 'SIM-0001-20260925'),
  (26, 1, '2026-09-26 23:55:00', '6088.959', '24.366', 'SIM-0001-20260926'),
  (27, 1, '2026-09-27 23:55:00', '6112.873', '23.913', 'SIM-0001-20260927'),
  (28, 1, '2026-09-28 23:55:00', '6153.910', '41.038', 'SIM-0001-20260928'),
  (29, 1, '2026-09-29 23:55:00', '6191.993', '38.083', 'SIM-0001-20260929'),
  (30, 1, '2026-09-30 23:55:00', '6227.417', '35.424', 'SIM-0001-20260930'),
  (31, 1, '2026-10-01 23:55:00', '6264.447', '37.030', 'SIM-0001-20261001'),
  (32, 1, '2026-10-02 23:55:00', '6302.796', '38.349', 'SIM-0001-20261002'),
  (33, 1, '2026-10-03 23:55:00', '6324.838', '22.042', 'SIM-0001-20261003'),
  (34, 1, '2026-10-04 23:55:00', '6347.482', '22.645', 'SIM-0001-20261004'),
  (35, 1, '2026-10-05 23:55:00', '6387.771', '40.289', 'SIM-0001-20261005'),
  (36, 1, '2026-10-06 23:55:00', '6427.012', '39.240', 'SIM-0001-20261006'),
  (37, 1, '2026-10-07 23:55:00', '6465.482', '38.471', 'SIM-0001-20261007'),
  (38, 2, '2026-09-01 23:55:00', '1811.087', '11.087', 'SIM-0002-20260901'),
  (39, 2, '2026-09-02 23:55:00', '1823.492', '12.405', 'SIM-0002-20260902'),
  (40, 2, '2026-09-03 23:55:00', '1835.230', '11.738', 'SIM-0002-20260903'),
  (41, 2, '2026-09-04 23:55:00', '1847.081', '11.851', 'SIM-0002-20260904'),
  (42, 2, '2026-09-05 23:55:00', '1854.164', '7.083', 'SIM-0002-20260905'),
  (43, 2, '2026-09-06 23:55:00', '1861.463', '7.299', 'SIM-0002-20260906'),
  (44, 2, '2026-09-07 23:55:00', '1873.460', '11.997', 'SIM-0002-20260907'),
  (45, 2, '2026-09-08 23:55:00', '1884.724', '11.264', 'SIM-0002-20260908'),
  (46, 2, '2026-09-09 23:55:00', '1896.736', '12.012', 'SIM-0002-20260909'),
  (47, 2, '2026-09-10 23:55:00', '1909.216', '12.480', 'SIM-0002-20260910'),
  (48, 2, '2026-09-11 23:55:00', '1921.409', '12.192', 'SIM-0002-20260911'),
  (49, 2, '2026-09-12 23:55:00', '1928.598', '7.190', 'SIM-0002-20260912'),
  (50, 2, '2026-09-13 23:55:00', '1936.278', '7.680', 'SIM-0002-20260913'),
  (51, 2, '2026-09-14 23:55:00', '1947.815', '11.537', 'SIM-0002-20260914'),
  (52, 2, '2026-09-15 23:55:00', '1959.661', '11.846', 'SIM-0002-20260915'),
  (53, 2, '2026-09-16 23:55:00', '1972.480', '12.818', 'SIM-0002-20260916'),
  (54, 2, '2026-09-17 23:55:00', '1984.440', '11.960', 'SIM-0002-20260917'),
  (55, 2, '2026-09-18 23:55:00', '1996.474', '12.035', 'SIM-0002-20260918'),
  (56, 2, '2026-09-19 23:55:00', '2003.127', '6.653', 'SIM-0002-20260919'),
  (57, 2, '2026-09-20 23:55:00', '2010.010', '6.883', 'SIM-0002-20260920'),
  (58, 2, '2026-09-21 23:55:00', '2021.298', '11.288', 'SIM-0002-20260921'),
  (59, 2, '2026-09-22 23:55:00', '2032.432', '11.134', 'SIM-0002-20260922'),
  (60, 2, '2026-09-23 23:55:00', '2044.825', '12.393', 'SIM-0002-20260923'),
  (61, 2, '2026-09-24 23:55:00', '2057.567', '12.743', 'SIM-0002-20260924'),
  (62, 2, '2026-09-25 23:55:00', '2068.804', '11.237', 'SIM-0002-20260925'),
  (63, 2, '2026-09-26 23:55:00', '2076.145', '7.341', 'SIM-0002-20260926'),
  (64, 2, '2026-09-27 23:55:00', '2083.311', '7.165', 'SIM-0002-20260927'),
  (65, 2, '2026-09-28 23:55:00', '2095.276', '11.966', 'SIM-0002-20260928'),
  (66, 2, '2026-09-29 23:55:00', '2106.756', '11.480', 'SIM-0002-20260929'),
  (67, 2, '2026-09-30 23:55:00', '2119.497', '12.741', 'SIM-0002-20260930'),
  (68, 2, '2026-10-01 23:55:00', '2131.740', '12.243', 'SIM-0002-20261001'),
  (69, 2, '2026-10-02 23:55:00', '2143.657', '11.917', 'SIM-0002-20261002'),
  (70, 2, '2026-10-03 23:55:00', '2168.857', '25.200', 'SIM-0002-20261003'),
  (71, 2, '2026-10-04 23:55:00', '2176.552', '7.695', 'SIM-0002-20261004'),
  (72, 2, '2026-10-05 23:55:00', '2189.487', '12.935', 'SIM-0002-20261005'),
  (73, 2, '2026-10-06 23:55:00', '2201.575', '12.088', 'SIM-0002-20261006'),
  (74, 2, '2026-10-07 23:55:00', '2213.690', '12.115', 'SIM-0002-20261007'),
  (75, 3, '2026-09-01 23:55:00', '3422.598', '22.598', 'SIM-0003-20260901'),
  (76, 3, '2026-09-02 23:55:00', '3443.920', '21.323', 'SIM-0003-20260902'),
  (77, 3, '2026-09-03 23:55:00', '3466.976', '23.055', 'SIM-0003-20260903'),
  (78, 3, '2026-09-04 23:55:00', '3488.982', '22.007', 'SIM-0003-20260904'),
  (79, 3, '2026-09-05 23:55:00', '3499.945', '10.963', 'SIM-0003-20260905'),
  (80, 3, '2026-09-06 23:55:00', '3511.622', '11.677', 'SIM-0003-20260906'),
  (81, 3, '2026-09-07 23:55:00', '3533.386', '21.764', 'SIM-0003-20260907'),
  (82, 3, '2026-09-08 23:55:00', '3554.662', '21.276', 'SIM-0003-20260908'),
  (83, 3, '2026-09-09 23:55:00', '3575.849', '21.187', 'SIM-0003-20260909'),
  (84, 3, '2026-09-10 23:55:00', '3596.206', '20.357', 'SIM-0003-20260910'),
  (85, 3, '2026-09-11 23:55:00', '3618.754', '22.548', 'SIM-0003-20260911'),
  (86, 3, '2026-09-12 23:55:00', '3629.925', '11.171', 'SIM-0003-20260912'),
  (87, 3, '2026-09-13 23:55:00', '3640.852', '10.926', 'SIM-0003-20260913'),
  (88, 3, '2026-09-14 23:55:00', '3662.932', '22.081', 'SIM-0003-20260914'),
  (89, 3, '2026-09-15 23:55:00', '3684.895', '21.963', 'SIM-0003-20260915'),
  (90, 3, '2026-09-16 23:55:00', '3708.379', '23.484', 'SIM-0003-20260916'),
  (91, 3, '2026-09-17 23:55:00', '3729.535', '21.156', 'SIM-0003-20260917'),
  (92, 3, '2026-09-18 23:55:00', '3751.484', '21.949', 'SIM-0003-20260918'),
  (93, 3, '2026-09-19 23:55:00', '3762.504', '11.020', 'SIM-0003-20260919'),
  (94, 3, '2026-09-20 23:55:00', '3789.540', '27.036', 'SIM-0003-20260920'),
  (95, 3, '2026-09-21 23:55:00', '3827.354', '37.814', 'SIM-0003-20260921'),
  (96, 3, '2026-09-22 23:55:00', '3865.246', '37.892', 'SIM-0003-20260922'),
  (97, 3, '2026-09-23 23:55:00', '3903.110', '37.865', 'SIM-0003-20260923'),
  (98, 3, '2026-09-24 23:55:00', '3941.204', '38.094', 'SIM-0003-20260924'),
  (99, 3, '2026-09-25 23:55:00', '3963.258', '22.053', 'SIM-0003-20260925'),
  (100, 3, '2026-09-26 23:55:00', '3974.175', '10.917', 'SIM-0003-20260926'),
  (101, 3, '2026-09-27 23:55:00', '3985.994', '11.819', 'SIM-0003-20260927'),
  (102, 3, '2026-09-28 23:55:00', '4009.639', '23.645', 'SIM-0003-20260928'),
  (103, 3, '2026-09-29 23:55:00', '4032.844', '23.205', 'SIM-0003-20260929'),
  (104, 3, '2026-09-30 23:55:00', '4054.771', '21.927', 'SIM-0003-20260930'),
  (105, 3, '2026-10-01 23:55:00', '4075.237', '20.466', 'SIM-0003-20261001'),
  (106, 3, '2026-10-02 23:55:00', '4096.415', '21.178', 'SIM-0003-20261002'),
  (107, 3, '2026-10-03 23:55:00', '4107.412', '10.997', 'SIM-0003-20261003'),
  (108, 3, '2026-10-04 23:55:00', '4117.702', '10.290', 'SIM-0003-20261004'),
  (109, 3, '2026-10-05 23:55:00', '4140.574', '22.871', 'SIM-0003-20261005'),
  (110, 3, '2026-10-06 23:55:00', '4162.261', '21.688', 'SIM-0003-20261006'),
  (111, 3, '2026-10-07 23:55:00', '4184.083', '21.822', 'SIM-0003-20261007'),
  (112, 4, '2026-09-01 23:55:00', '614.150', '4.150', 'SIM-0004-20260901'),
  (113, 4, '2026-09-02 23:55:00', '618.290', '4.140', 'SIM-0004-20260902'),
  (114, 4, '2026-09-03 23:55:00', '622.848', '4.558', 'SIM-0004-20260903'),
  (115, 4, '2026-09-04 23:55:00', '627.659', '4.811', 'SIM-0004-20260904'),
  (116, 4, '2026-09-05 23:55:00', '628.499', '0.840', 'SIM-0004-20260905'),
  (117, 4, '2026-09-06 23:55:00', '629.442', '0.942', 'SIM-0004-20260906'),
  (118, 4, '2026-09-07 23:55:00', '633.760', '4.318', 'SIM-0004-20260907'),
  (119, 4, '2026-09-08 23:55:00', '638.347', '4.587', 'SIM-0004-20260908'),
  (120, 4, '2026-09-09 23:55:00', '643.029', '4.681', 'SIM-0004-20260909'),
  (121, 4, '2026-09-10 23:55:00', '647.857', '4.829', 'SIM-0004-20260910'),
  (122, 4, '2026-09-11 23:55:00', '652.479', '4.621', 'SIM-0004-20260911'),
  (123, 4, '2026-09-12 23:55:00', '653.398', '0.919', 'SIM-0004-20260912'),
  (124, 4, '2026-09-13 23:55:00', '654.248', '0.850', 'SIM-0004-20260913'),
  (125, 4, '2026-09-14 23:55:00', '658.614', '4.366', 'SIM-0004-20260914'),
  (126, 4, '2026-09-15 23:55:00', '663.174', '4.560', 'SIM-0004-20260915'),
  (127, 4, '2026-09-16 23:55:00', '667.868', '4.694', 'SIM-0004-20260916'),
  (128, 4, '2026-09-17 23:55:00', '672.692', '4.824', 'SIM-0004-20260917'),
  (129, 4, '2026-09-18 23:55:00', '677.186', '4.494', 'SIM-0004-20260918'),
  (130, 4, '2026-09-19 23:55:00', '678.118', '0.932', 'SIM-0004-20260919'),
  (131, 4, '2026-09-20 23:55:00', '678.965', '0.847', 'SIM-0004-20260920'),
  (132, 4, '2026-09-21 23:55:00', '683.266', '4.301', 'SIM-0004-20260921'),
  (133, 4, '2026-09-22 23:55:00', '687.829', '4.563', 'SIM-0004-20260922'),
  (134, 4, '2026-09-23 23:55:00', '692.659', '4.830', 'SIM-0004-20260923'),
  (135, 4, '2026-09-24 23:55:00', '697.430', '4.771', 'SIM-0004-20260924'),
  (136, 4, '2026-09-25 23:55:00', '701.933', '4.503', 'SIM-0004-20260925'),
  (137, 4, '2026-09-26 23:55:00', '702.773', '0.840', 'SIM-0004-20260926'),
  (138, 4, '2026-09-27 23:55:00', '703.698', '0.924', 'SIM-0004-20260927'),
  (139, 4, '2026-09-28 23:55:00', '708.511', '4.813', 'SIM-0004-20260928'),
  (140, 4, '2026-09-29 23:55:00', '713.215', '4.704', 'SIM-0004-20260929'),
  (141, 4, '2026-09-30 23:55:00', '718.014', '4.799', 'SIM-0004-20260930'),
  (142, 4, '2026-10-01 23:55:00', '722.374', '4.360', 'SIM-0004-20261001'),
  (143, 4, '2026-10-02 23:55:00', '726.811', '4.437', 'SIM-0004-20261002'),
  (144, 4, '2026-10-03 23:55:00', '727.755', '0.944', 'SIM-0004-20261003'),
  (145, 4, '2026-10-04 23:55:00', '728.658', '0.903', 'SIM-0004-20261004'),
  (146, 4, '2026-10-05 23:55:00', '732.940', '4.282', 'SIM-0004-20261005'),
  (147, 4, '2026-10-06 23:55:00', '737.090', '4.150', 'SIM-0004-20261006'),
  (148, 4, '2026-10-07 23:55:00', '741.306', '4.216', 'SIM-0004-20261007'),
  (149, 5, '2026-09-01 23:55:00', '4131.861', '31.861', 'SIM-0005-20260901'),
  (150, 5, '2026-09-02 23:55:00', '4159.708', '27.847', 'SIM-0005-20260902'),
  (151, 5, '2026-09-03 23:55:00', '4188.974', '29.266', 'SIM-0005-20260903'),
  (152, 5, '2026-09-04 23:55:00', '4218.270', '29.296', 'SIM-0005-20260904'),
  (153, 5, '2026-09-05 23:55:00', '4249.564', '31.294', 'SIM-0005-20260905'),
  (154, 5, '2026-09-06 23:55:00', '4277.287', '27.724', 'SIM-0005-20260906'),
  (155, 5, '2026-09-07 23:55:00', '4307.337', '30.050', 'SIM-0005-20260907'),
  (156, 5, '2026-09-08 23:55:00', '4336.511', '29.173', 'SIM-0005-20260908'),
  (157, 5, '2026-09-09 23:55:00', '4365.568', '29.058', 'SIM-0005-20260909'),
  (158, 5, '2026-09-10 23:55:00', '4394.733', '29.165', 'SIM-0005-20260910'),
  (159, 5, '2026-09-11 23:55:00', '4422.916', '28.183', 'SIM-0005-20260911'),
  (160, 5, '2026-09-12 23:55:00', '4455.070', '32.154', 'SIM-0005-20260912'),
  (161, 5, '2026-09-13 23:55:00', '4485.414', '30.344', 'SIM-0005-20260913'),
  (162, 5, '2026-09-14 23:55:00', '4516.877', '31.464', 'SIM-0005-20260914'),
  (163, 5, '2026-09-15 23:55:00', '4545.216', '28.339', 'SIM-0005-20260915'),
  (164, 5, '2026-09-16 23:55:00', '4575.310', '30.094', 'SIM-0005-20260916'),
  (165, 5, '2026-09-17 23:55:00', '4604.992', '29.681', 'SIM-0005-20260917'),
  (166, 5, '2026-09-18 23:55:00', '4634.206', '29.215', 'SIM-0005-20260918'),
  (167, 5, '2026-09-19 23:55:00', '4664.678', '30.471', 'SIM-0005-20260919'),
  (168, 5, '2026-09-20 23:55:00', '4695.535', '30.857', 'SIM-0005-20260920'),
  (169, 5, '2026-09-21 23:55:00', '4723.468', '27.934', 'SIM-0005-20260921'),
  (170, 5, '2026-09-22 23:55:00', '4752.984', '29.516', 'SIM-0005-20260922'),
  (171, 5, '2026-09-23 23:55:00', '4781.523', '28.538', 'SIM-0005-20260923'),
  (172, 5, '2026-09-24 23:55:00', '4813.546', '32.023', 'SIM-0005-20260924'),
  (173, 5, '2026-09-25 23:55:00', '4841.363', '27.817', 'SIM-0005-20260925'),
  (174, 5, '2026-09-26 23:55:00', '4871.578', '30.215', 'SIM-0005-20260926'),
  (175, 5, '2026-09-27 23:55:00', '4903.205', '31.627', 'SIM-0005-20260927'),
  (176, 5, '2026-09-28 23:55:00', '4932.973', '29.769', 'SIM-0005-20260928'),
  (177, 5, '2026-09-29 23:55:00', '4964.196', '31.223', 'SIM-0005-20260929'),
  (178, 5, '2026-09-30 23:55:00', '4992.701', '28.505', 'SIM-0005-20260930'),
  (179, 5, '2026-10-01 23:55:00', '5023.714', '31.013', 'SIM-0005-20261001'),
  (180, 5, '2026-10-02 23:55:00', '5055.527', '31.814', 'SIM-0005-20261002'),
  (181, 5, '2026-10-03 23:55:00', '5083.747', '28.220', 'SIM-0005-20261003'),
  (182, 5, '2026-10-04 23:55:00', '5113.891', '30.144', 'SIM-0005-20261004'),
  (183, 5, '2026-10-05 23:55:00', '5170.891', '57.000', 'SIM-0005-20261005'),
  (184, 5, '2026-10-06 23:55:00', '5227.891', '57.000', 'SIM-0005-20261006'),
  (185, 5, '2026-10-07 23:55:00', '5260.082', '32.192', 'SIM-0005-20261007'),
  (186, 6, '2026-09-01 23:55:00', '1507.565', '7.565', 'SIM-0006-20260901'),
  (187, 6, '2026-09-02 23:55:00', '1516.006', '8.441', 'SIM-0006-20260902'),
  (188, 6, '2026-09-03 23:55:00', '1523.865', '7.859', 'SIM-0006-20260903'),
  (189, 6, '2026-09-04 23:55:00', '1531.770', '7.904', 'SIM-0006-20260904'),
  (190, 6, '2026-09-05 23:55:00', '1539.660', '7.890', 'SIM-0006-20260905'),
  (191, 6, '2026-09-06 23:55:00', '1547.120', '7.461', 'SIM-0006-20260906'),
  (192, 6, '2026-09-07 23:55:00', '1554.871', '7.750', 'SIM-0006-20260907'),
  (193, 6, '2026-09-08 23:55:00', '1562.671', '7.800', 'SIM-0006-20260908'),
  (194, 6, '2026-09-09 23:55:00', '1570.368', '7.697', 'SIM-0006-20260909'),
  (195, 6, '2026-09-10 23:55:00', '1578.365', '7.997', 'SIM-0006-20260910'),
  (196, 6, '2026-09-11 23:55:00', '1586.724', '8.359', 'SIM-0006-20260911'),
  (197, 6, '2026-09-12 23:55:00', '1594.616', '7.892', 'SIM-0006-20260912'),
  (198, 6, '2026-09-13 23:55:00', '1602.575', '7.959', 'SIM-0006-20260913'),
  (199, 6, '2026-09-14 23:55:00', '1610.352', '7.777', 'SIM-0006-20260914'),
  (200, 6, '2026-09-15 23:55:00', '1618.329', '7.977', 'SIM-0006-20260915'),
  (201, 6, '2026-09-16 23:55:00', '1625.843', '7.514', 'SIM-0006-20260916'),
  (202, 6, '2026-09-17 23:55:00', '1634.222', '8.380', 'SIM-0006-20260917'),
  (203, 6, '2026-09-18 23:55:00', '1642.602', '8.380', 'SIM-0006-20260918'),
  (204, 6, '2026-09-19 23:55:00', '1651.007', '8.405', 'SIM-0006-20260919'),
  (205, 6, '2026-09-20 23:55:00', '1659.452', '8.445', 'SIM-0006-20260920'),
  (206, 6, '2026-09-21 23:55:00', '1667.108', '7.656', 'SIM-0006-20260921'),
  (207, 6, '2026-09-22 23:55:00', '1675.689', '8.581', 'SIM-0006-20260922'),
  (208, 6, '2026-09-23 23:55:00', '1684.173', '8.485', 'SIM-0006-20260923'),
  (209, 6, '2026-09-24 23:55:00', '1692.360', '8.186', 'SIM-0006-20260924'),
  (210, 6, '2026-09-25 23:55:00', '1700.242', '7.882', 'SIM-0006-20260925'),
  (211, 7, '2026-09-01 23:55:00', '2314.635', '14.635', 'SIM-0007-20260901'),
  (212, 7, '2026-09-02 23:55:00', '2329.417', '14.783', 'SIM-0007-20260902'),
  (213, 7, '2026-09-03 23:55:00', '2343.799', '14.382', 'SIM-0007-20260903'),
  (214, 7, '2026-09-04 23:55:00', '2358.832', '15.033', 'SIM-0007-20260904'),
  (215, 7, '2026-09-05 23:55:00', '2373.867', '15.035', 'SIM-0007-20260905'),
  (216, 7, '2026-09-06 23:55:00', '2388.422', '14.554', 'SIM-0007-20260906'),
  (217, 7, '2026-09-07 23:55:00', '2402.561', '14.139', 'SIM-0007-20260907'),
  (218, 7, '2026-09-08 23:55:00', '2416.723', '14.162', 'SIM-0007-20260908'),
  (219, 7, '2026-09-09 23:55:00', '2430.809', '14.086', 'SIM-0007-20260909'),
  (220, 7, '2026-09-10 23:55:00', '2443.934', '13.126', 'SIM-0007-20260910'),
  (221, 7, '2026-09-11 23:55:00', '2458.418', '14.484', 'SIM-0007-20260911'),
  (222, 7, '2026-09-12 23:55:00', '2473.956', '15.537', 'SIM-0007-20260912'),
  (223, 7, '2026-09-13 23:55:00', '2489.523', '15.568', 'SIM-0007-20260913'),
  (224, 7, '2026-09-14 23:55:00', '2502.884', '13.360', 'SIM-0007-20260914'),
  (225, 7, '2026-09-15 23:55:00', '2516.424', '13.540', 'SIM-0007-20260915'),
  (226, 7, '2026-09-16 23:55:00', '2529.904', '13.481', 'SIM-0007-20260916'),
  (227, 7, '2026-09-17 23:55:00', '2544.029', '14.125', 'SIM-0007-20260917'),
  (228, 7, '2026-09-18 23:55:00', '2557.136', '13.107', 'SIM-0007-20260918'),
  (229, 7, '2026-09-19 23:55:00', '2571.954', '14.818', 'SIM-0007-20260919'),
  (230, 7, '2026-09-20 23:55:00', '2588.475', '16.521', 'SIM-0007-20260920'),
  (231, 7, '2026-09-21 23:55:00', '2601.739', '13.264', 'SIM-0007-20260921'),
  (232, 7, '2026-09-22 23:55:00', '2616.152', '14.413', 'SIM-0007-20260922'),
  (233, 7, '2026-09-23 23:55:00', '2630.733', '14.580', 'SIM-0007-20260923'),
  (234, 7, '2026-09-24 23:55:00', '2645.231', '14.498', 'SIM-0007-20260924'),
  (235, 7, '2026-09-25 23:55:00', '2658.526', '13.296', 'SIM-0007-20260925'),
  (236, 7, '2026-09-26 23:55:00', '2674.247', '15.721', 'SIM-0007-20260926'),
  (237, 7, '2026-09-27 23:55:00', '2689.663', '15.416', 'SIM-0007-20260927'),
  (238, 7, '2026-09-28 23:55:00', '2703.163', '13.500', 'SIM-0007-20260928'),
  (239, 7, '2026-09-29 23:55:00', '2717.919', '14.756', 'SIM-0007-20260929'),
  (240, 7, '2026-09-30 23:55:00', '2731.451', '13.532', 'SIM-0007-20260930'),
  (241, 7, '2026-10-01 23:55:00', '2745.035', '13.585', 'SIM-0007-20261001'),
  (242, 7, '2026-10-02 23:55:00', '2758.500', '13.464', 'SIM-0007-20261002'),
  (243, 7, '2026-10-03 23:55:00', '2772.823', '14.323', 'SIM-0007-20261003'),
  (244, 7, '2026-10-04 23:55:00', '2788.005', '15.182', 'SIM-0007-20261004'),
  (245, 7, '2026-10-05 23:55:00', '2802.897', '14.892', 'SIM-0007-20261005'),
  (246, 7, '2026-10-06 23:55:00', '2817.517', '14.620', 'SIM-0007-20261006'),
  (247, 7, '2026-10-07 23:55:00', '2831.325', '13.809', 'SIM-0007-20261007'),
  (248, 8, '2026-09-01 23:55:00', '2916.604', '16.604', 'SIM-0008-20260901'),
  (249, 8, '2026-09-02 23:55:00', '2933.442', '16.838', 'SIM-0008-20260902'),
  (250, 8, '2026-09-03 23:55:00', '2950.068', '16.626', 'SIM-0008-20260903'),
  (251, 8, '2026-09-04 23:55:00', '2966.983', '16.914', 'SIM-0008-20260904'),
  (252, 8, '2026-09-05 23:55:00', '2969.763', '2.780', 'SIM-0008-20260905'),
  (253, 8, '2026-09-06 23:55:00', '2972.496', '2.733', 'SIM-0008-20260906'),
  (254, 8, '2026-09-07 23:55:00', '2991.752', '19.256', 'SIM-0008-20260907'),
  (255, 8, '2026-09-08 23:55:00', '3009.321', '17.569', 'SIM-0008-20260908'),
  (256, 8, '2026-09-09 23:55:00', '3028.127', '18.806', 'SIM-0008-20260909'),
  (257, 8, '2026-09-10 23:55:00', '3046.435', '18.309', 'SIM-0008-20260910'),
  (258, 8, '2026-09-11 23:55:00', '3064.881', '18.446', 'SIM-0008-20260911'),
  (259, 8, '2026-09-12 23:55:00', '3086.481', '21.600', 'SIM-0008-20260912'),
  (260, 8, '2026-09-13 23:55:00', '3089.365', '2.883', 'SIM-0008-20260913'),
  (261, 8, '2026-09-14 23:55:00', '3106.835', '17.470', 'SIM-0008-20260914'),
  (262, 8, '2026-09-15 23:55:00', '3124.016', '17.181', 'SIM-0008-20260915'),
  (263, 8, '2026-09-16 23:55:00', '3141.908', '17.892', 'SIM-0008-20260916'),
  (264, 8, '2026-09-17 23:55:00', '3161.288', '19.380', 'SIM-0008-20260917'),
  (265, 8, '2026-09-18 23:55:00', '3180.378', '19.090', 'SIM-0008-20260918'),
  (266, 8, '2026-09-19 23:55:00', '3183.159', '2.781', 'SIM-0008-20260919'),
  (267, 8, '2026-09-20 23:55:00', '3186.015', '2.856', 'SIM-0008-20260920'),
  (268, 8, '2026-09-21 23:55:00', '3204.537', '18.522', 'SIM-0008-20260921'),
  (269, 8, '2026-09-22 23:55:00', '3223.757', '19.220', 'SIM-0008-20260922'),
  (270, 8, '2026-09-23 23:55:00', '3241.438', '17.680', 'SIM-0008-20260923'),
  (271, 8, '2026-09-24 23:55:00', '3260.725', '19.288', 'SIM-0008-20260924'),
  (272, 8, '2026-09-25 23:55:00', '3278.312', '17.586', 'SIM-0008-20260925'),
  (273, 8, '2026-09-26 23:55:00', '3281.113', '2.802', 'SIM-0008-20260926'),
  (274, 8, '2026-09-27 23:55:00', '3283.786', '2.673', 'SIM-0008-20260927'),
  (275, 8, '2026-09-28 23:55:00', '3300.414', '16.628', 'SIM-0008-20260928'),
  (276, 8, '2026-09-29 23:55:00', '3318.977', '18.562', 'SIM-0008-20260929'),
  (277, 8, '2026-09-30 23:55:00', '3336.371', '17.394', 'SIM-0008-20260930'),
  (278, 8, '2026-10-01 23:55:00', '3355.690', '19.320', 'SIM-0008-20261001'),
  (279, 8, '2026-10-02 23:55:00', '3374.554', '18.864', 'SIM-0008-20261002'),
  (280, 8, '2026-10-03 23:55:00', '3377.091', '2.537', 'SIM-0008-20261003'),
  (281, 8, '2026-10-04 23:55:00', '3379.906', '2.816', 'SIM-0008-20261004'),
  (282, 8, '2026-10-05 23:55:00', '3397.385', '17.478', 'SIM-0008-20261005'),
  (283, 8, '2026-10-06 23:55:00', '3416.545', '19.161', 'SIM-0008-20261006'),
  (284, 8, '2026-10-07 23:55:00', '3434.667', '18.121', 'SIM-0008-20261007'),
  (285, 9, '2026-09-01 23:55:00', '805.849', '5.849', 'SIM-0009-20260901'),
  (286, 9, '2026-09-02 23:55:00', '811.907', '6.058', 'SIM-0009-20260902'),
  (287, 9, '2026-09-03 23:55:00', '818.120', '6.213', 'SIM-0009-20260903'),
  (288, 9, '2026-09-04 23:55:00', '823.748', '5.628', 'SIM-0009-20260904'),
  (289, 9, '2026-09-05 23:55:00', '824.665', '0.917', 'SIM-0009-20260905'),
  (290, 9, '2026-09-06 23:55:00', '825.510', '0.845', 'SIM-0009-20260906'),
  (291, 9, '2026-09-07 23:55:00', '831.151', '5.641', 'SIM-0009-20260907'),
  (292, 9, '2026-09-08 23:55:00', '837.011', '5.860', 'SIM-0009-20260908'),
  (293, 9, '2026-09-09 23:55:00', '843.153', '6.142', 'SIM-0009-20260909'),
  (294, 9, '2026-09-10 23:55:00', '849.302', '6.150', 'SIM-0009-20260910'),
  (295, 9, '2026-09-11 23:55:00', '854.850', '5.548', 'SIM-0009-20260911'),
  (296, 9, '2026-09-12 23:55:00', '855.761', '0.911', 'SIM-0009-20260912'),
  (297, 9, '2026-09-13 23:55:00', '856.641', '0.879', 'SIM-0009-20260913'),
  (298, 9, '2026-09-14 23:55:00', '862.529', '5.889', 'SIM-0009-20260914'),
  (299, 9, '2026-09-15 23:55:00', '868.279', '5.750', 'SIM-0009-20260915'),
  (300, 9, '2026-09-16 23:55:00', '874.203', '5.924', 'SIM-0009-20260916'),
  (301, 9, '2026-09-17 23:55:00', '879.934', '5.731', 'SIM-0009-20260917'),
  (302, 9, '2026-09-18 23:55:00', '885.574', '5.640', 'SIM-0009-20260918'),
  (303, 9, '2026-09-19 23:55:00', '886.480', '0.906', 'SIM-0009-20260919'),
  (304, 9, '2026-09-20 23:55:00', '887.404', '0.923', 'SIM-0009-20260920'),
  (305, 9, '2026-09-21 23:55:00', '893.821', '6.417', 'SIM-0009-20260921'),
  (306, 9, '2026-09-22 23:55:00', '899.997', '6.176', 'SIM-0009-20260922'),
  (307, 9, '2026-09-23 23:55:00', '905.898', '5.901', 'SIM-0009-20260923'),
  (308, 9, '2026-09-24 23:55:00', '911.663', '5.765', 'SIM-0009-20260924'),
  (309, 9, '2026-09-25 23:55:00', '917.325', '5.662', 'SIM-0009-20260925'),
  (310, 9, '2026-09-26 23:55:00', '918.156', '0.831', 'SIM-0009-20260926'),
  (311, 9, '2026-09-27 23:55:00', '919.024', '0.868', 'SIM-0009-20260927'),
  (312, 9, '2026-09-28 23:55:00', '925.004', '5.980', 'SIM-0009-20260928'),
  (313, 9, '2026-09-29 23:55:00', '930.777', '5.773', 'SIM-0009-20260929'),
  (314, 9, '2026-09-30 23:55:00', '936.599', '5.822', 'SIM-0009-20260930'),
  (315, 9, '2026-10-01 23:55:00', '943.026', '6.426', 'SIM-0009-20261001');

-- 7) META_CONSUMO
insert into meta_consumo (id_meta, id_unidade, periodo_inicio, periodo_fim, limite_consumo_m3, descricao, status) values
  (1, 1, '2026-09-01', '2026-09-30', '1500.000', 'Meta mensal de setembro', 'Encerrada'),
  (2, 1, '2026-10-01', '2026-10-31', '1535.000', 'Meta mensal de outubro', 'Encerrada'),
  (3, 2, '2026-09-01', '2026-09-30', '640.000', 'Meta mensal de setembro', 'Encerrada'),
  (4, 2, '2026-10-01', '2026-10-31', '655.000', 'Meta mensal de outubro', 'Encerrada'),
  (5, 3, '2026-09-01', '2026-09-30', '120.000', 'Meta mensal de setembro', 'Encerrada'),
  (6, 3, '2026-10-01', '2026-10-31', '120.000', 'Meta mensal de outubro', 'Encerrada'),
  (7, 4, '2026-09-01', '2026-09-30', '1275.000', 'Meta mensal de setembro', 'Encerrada'),
  (8, 4, '2026-10-01', '2026-10-31', '1320.000', 'Meta mensal de outubro', 'Encerrada'),
  (9, 5, '2026-09-01', '2026-09-30', '395.000', 'Meta de setembro - redução de 8% sobre o histórico', 'Encerrada'),
  (10, 5, '2026-10-01', '2026-10-31', '500.000', 'Meta mensal de outubro', 'Encerrada'),
  (11, 6, '2026-09-01', '2026-09-30', '625.000', 'Meta mensal de setembro', 'Encerrada'),
  (12, 6, '2026-10-01', '2026-10-31', '630.000', 'Meta mensal de outubro', 'Encerrada'),
  (13, 7, '2026-09-01', '2026-09-30', '50.000', 'Meta cancelada - ginásio em reforma', 'Cancelada'),
  (14, 1, '2026-11-01', '2026-11-30', '1283.000', 'Meta de novembro sugerida: reduzir 10% da média histórica', 'Ativa'),
  (15, 2, '2026-11-01', '2026-11-30', '546.000', 'Meta de novembro sugerida: reduzir 10% da média histórica; a unidade vinha aumentando', 'Ativa'),
  (16, 3, '2026-11-01', '2026-11-30', '99.000', 'Meta de novembro sugerida: reduzir 10% da média histórica', 'Ativa');

-- 8) ALERTA
-- Alertas registram eventos de consumo; atribuição e andamento ficam na inspeção.
insert into alerta
(id_alerta, id_registro, id_meta, tipo_alerta, descricao, data_hora, nivel) values
  (1, 259, null, 'Variação de consumo', 'Hidrômetro HD-2025-0008: leitura 21,600 m³, 17,5% acima do padrão habitual de 18,380 m³; abaixo do limite configurado de 20%.', '2026-09-13 00:00:00', 'Medio'),
  (2, 94, null, 'Pico de consumo', 'Possível problema em conexão hidráulica. Hidrômetro HD-2025-0003: 27,040 m³; padrão 21,960 m³; aumento 23,1%, acima do limite de 20%.', '2026-09-21 00:00:00', 'Alto'),
  (3, 238, 9, 'Meta mensal excedida', 'O consumo acumulado ultrapassou o limite mensal definido para a unidade.', '2026-09-29 00:01:00', 'Critico'),
  (4, 104, 3, 'Meta mensal excedida', 'O consumo acumulado ultrapassou o limite mensal definido para a unidade.', '2026-10-01 00:01:00', 'Critico'),
  (5, 70, null, 'Pico de consumo', 'Suspeita de torneira com vazamento contínuo. Hidrômetro HD-2025-0002: 25,200 m³; padrão 11,940 m³; aumento 111,0%, acima do limite de 20%.', '2026-10-04 00:00:00', 'Alto'),
  (6, 183, null, 'Pico de consumo', 'Possível vazamento em tubulação. Hidrômetro HD-2025-0005: 57,000 m³; padrão 30,580 m³; aumento 86,4%, acima do limite de 20%.', '2026-10-06 00:00:00', 'Alto'),
  (7, 30, 1, 'Proximidade da meta', 'A unidade utilizou mais de 80% da meta mensal. Acompanhe as próximas leituras.', '2026-09-30 23:56:00', 'Medio');

-- 9) INSPECAO
-- Cada inspeção pertence diretamente ao alerta atendido. Os dois antigos registros
-- sem alerta vinculado foram retirados porque não havia uma chave de atendimento válida.
insert into inspecao (id_inspecao, id_alerta, id_usuario_responsavel, data_inspecao, descricao, resultado, status, problema_identificado, problema_resolvido) values
  (1, 2, 3, '2026-09-21 14:00:00', 'Inspeção da rede interna e do cavalete do hidrômetro.', 'Vazamento confirmado no ramal subterrâneo próximo à doca 3.', 'Concluida', true, true),
  (2, 1, 10, '2026-09-14 15:00:00', 'Vistoria nas áreas externas e jardim do campus.', 'Sistema de irrigação com timer desregulado, funcionando também no fim de semana.', 'Concluida', true, true),
  (3, 5, 3, '2026-11-18 09:00:00', 'Verificar lavadoras e válvulas da linha 2 da fábrica.', null, 'Em andamento', true, null);
