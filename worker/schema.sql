CREATE TABLE IF NOT EXISTS pedidos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  nome        TEXT    NOT NULL,
  modelo      TEXT    NOT NULL,
  tamanho     TEXT    NOT NULL,
  nome_costas TEXT    NOT NULL,
  whats       TEXT,
  pago        INTEGER NOT NULL DEFAULT 0,
  criado_em   TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pedidos_criado_em ON pedidos (criado_em DESC);

CREATE TABLE IF NOT EXISTS rate_limit (
  ip_hash   TEXT NOT NULL,
  criado_em TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit ON rate_limit (ip_hash, criado_em);

-- Inscrições da inauguração da raia (05/12/2026).
-- `chave` é um UUID gerado pelo Worker para ligar os atletas à equipe dentro
-- do mesmo batch, sem depender de last_insert_rowid.
CREATE TABLE IF NOT EXISTS equipes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  chave      TEXT    NOT NULL UNIQUE,
  prova      TEXT    NOT NULL,
  nome       TEXT    NOT NULL,
  origem     TEXT    NOT NULL,
  whats      TEXT    NOT NULL,
  criado_em  TEXT    NOT NULL
);

-- Uma linha por atleta. Em prova individual, equipe_id e ordem ficam NULL.
-- coberto_por aponta para a primeira inscrição da mesma pessoa: R$ 80 é por pessoa no evento todo
CREATE TABLE IF NOT EXISTS inscricoes (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  prova           TEXT    NOT NULL,
  equipe_id       INTEGER REFERENCES equipes(id),
  ordem           INTEGER,
  nome            TEXT    NOT NULL,
  nome_norm       TEXT    NOT NULL,
  sexo            TEXT    NOT NULL CHECK (sexo IN ('F', 'M')),
  nascimento      TEXT    NOT NULL,
  origem          TEXT    NOT NULL,
  whats           TEXT    NOT NULL,
  valor_centavos  INTEGER NOT NULL,
  coberto_por     INTEGER REFERENCES inscricoes(id),
  pago            INTEGER NOT NULL DEFAULT 0,
  criado_em       TEXT    NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_inscricoes_unica ON inscricoes (prova, nome_norm, nascimento);
