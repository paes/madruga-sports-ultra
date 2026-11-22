import { idadeNoEvento } from "./validacaoInscricao.js";

// A consulta pública não seleciona whats, nascimento, origem nem valor — a
// separação acontece aqui, no SQL, como na listagem de pedidos. `confirmado`
// junta pago e isento para não revelar quem tem de 12 a 16 anos.
const SQL_PUBLICO = `
  SELECT i.id, i.prova, i.equipe_id, i.ordem, i.nome, e.nome AS equipe,
         CASE WHEN i.pago = 1 OR i.valor_centavos = 0 THEN 1 ELSE 0 END AS confirmado
    FROM inscricoes i
    LEFT JOIN equipes e ON e.id = i.equipe_id
   ORDER BY i.id`;

const SQL_ADMIN = `
  SELECT i.id, i.prova, i.equipe_id, i.ordem, i.nome, e.nome AS equipe, i.sexo,
         i.nascimento, i.origem, i.whats, i.valor_centavos, i.pago, i.criado_em
    FROM inscricoes i
    LEFT JOIN equipes e ON e.id = i.equipe_id`;

function paraPublico(l) {
  return {
    id: l.id,
    prova: l.prova,
    equipeId: l.equipe_id,
    equipe: l.equipe,
    ordem: l.ordem,
    nome: l.nome,
    confirmado: l.confirmado === 1,
  };
}

function paraAdmin(l) {
  return {
    id: l.id,
    prova: l.prova,
    equipeId: l.equipe_id,
    equipe: l.equipe,
    ordem: l.ordem,
    nome: l.nome,
    sexo: l.sexo,
    nascimento: l.nascimento,
    idade: idadeNoEvento(l.nascimento),
    origem: l.origem,
    whats: l.whats,
    valorCentavos: l.valor_centavos,
    pago: l.pago === 1,
    isento: l.valor_centavos === 0,
    ts: l.criado_em,
  };
}

export async function jaInscrito(db, prova, atletas) {
  for (const a of atletas) {
    const linha = await db
      .prepare(
        "SELECT 1 AS x FROM inscricoes WHERE prova = ? AND nome_norm = ? AND nascimento = ? LIMIT 1"
      )
      .bind(prova, a.nomeNorm, a.nascimento)
      .first();
    if (linha) return a.nome;
  }
  return null;
}

// Tudo num batch só: o D1 roda o batch como transação, então ou entram a
// equipe e os 4 atletas, ou nada.
export async function criarInscricao(db, inscricao, criadoEm = new Date().toISOString()) {
  const { prova, equipe, origem, whats, atletas, totalCentavos } = inscricao;
  const comandos = [];
  const chave = equipe ? crypto.randomUUID() : null;

  if (equipe) {
    comandos.push(
      db
        .prepare(
          "INSERT INTO equipes (chave, prova, nome, origem, whats, criado_em) VALUES (?, ?, ?, ?, ?, ?)"
        )
        .bind(chave, prova, equipe.nome, origem, whats, criadoEm)
    );
  }

  const equipeId = chave ? "(SELECT id FROM equipes WHERE chave = ?)" : "NULL";
  for (const a of atletas) {
    comandos.push(
      db
        .prepare(
          `INSERT INTO inscricoes
             (prova, equipe_id, ordem, nome, nome_norm, sexo, nascimento, origem, whats, valor_centavos, pago, criado_em)
           VALUES (?, ${equipeId}, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
        )
        .bind(
          prova,
          ...(chave ? [chave] : []),
          a.ordem,
          a.nome,
          a.nomeNorm,
          a.sexo,
          a.nascimento,
          origem,
          whats,
          a.valorCentavos,
          criadoEm
        )
    );
  }

  await db.batch(comandos);

  return {
    prova,
    equipe: equipe ? equipe.nome : null,
    atletas: atletas.map((a) => ({ nome: a.nome, ordem: a.ordem, valorCentavos: a.valorCentavos })),
    totalCentavos,
  };
}

export async function listarInscricoes(db, { admin = false } = {}) {
  const sql = admin ? `${SQL_ADMIN} ORDER BY i.id` : SQL_PUBLICO;
  const { results } = await db.prepare(sql).all();
  return results.map(admin ? paraAdmin : paraPublico);
}

export async function marcarInscricaoPaga(db, id, pago) {
  const { meta } = await db
    .prepare("UPDATE inscricoes SET pago = ? WHERE id = ?")
    .bind(pago ? 1 : 0, id)
    .run();
  if (meta.changes === 0) return null;
  const linha = await db.prepare(`${SQL_ADMIN} WHERE i.id = ?`).bind(id).first();
  // UPDATE e SELECT não são atômicos: se a linha sumir no meio, não encontrado.
  return linha ? paraAdmin(linha) : null;
}
