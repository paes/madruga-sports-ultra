import { listarPedidos, criarPedido, marcarPago } from "./db.js";
import { validarPedido } from "./validacao.js";
import { validarInscricao } from "./validacaoInscricao.js";
import {
  criarInscricao,
  jaInscrito,
  listarInscricoes,
  marcarInscricaoPaga,
} from "./dbInscricoes.js";
import { VALIDADE_MS, gerarToken, verificarLogin, verificarToken } from "./auth.js";
import {
  LIMITE_INSCRICAO,
  LIMITE_LOGIN,
  dentroDoLimite,
  escopoInscricao,
  escopoLogin,
  hashIp,
  limparAntigos,
  registrarEnvio,
} from "./rateLimit.js";

const ORIGEM_PERMITIDA = "https://madruga-sports.pages.dev";

// ORIGEM_DEV só existe no .dev.vars do desenvolvimento local (wrangler dev).
// Em produção ela não é definida, e só o Pages fica liberado.
function origemLiberada(request, env) {
  const origem = request.headers.get("Origin");
  if (origem === ORIGEM_PERMITIDA) return origem;
  if (env.ORIGEM_DEV && origem === env.ORIGEM_DEV) return origem;
  return null;
}

function cors(origem) {
  const cabecalhos = {
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
  if (origem) {
    cabecalhos["Access-Control-Allow-Origin"] = origem;
  }
  return cabecalhos;
}

export function json(dados, status, origem) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: {
      "Content-Type": "application/json",
      // Nada aqui deve ir para cache de disco: as listagens de admin carregam
      // telefones, e as públicas mudam a cada envio novo.
      "Cache-Control": "no-store",
      ...cors(origem),
    },
  });
}

export function erro(mensagem, status, origem) {
  return json({ erro: mensagem }, status, origem);
}

const ipDaRequisicao = (request) =>
  request.headers.get("CF-Connecting-IP") || "desconhecido";

// `JSON.parse("null")` não lança: sem a checagem de objeto, um corpo `null`
// viraria TypeError e 500 numa rota aberta.
async function lerJson(request) {
  try {
    const corpo = await request.json();
    return corpo && typeof corpo === "object" && !Array.isArray(corpo) ? corpo : null;
  } catch {
    return null;
  }
}

async function postPedido(request, env, origem) {
  let corpo;
  try {
    corpo = await request.json();
  } catch {
    return erro("Corpo inválido.", 400, origem);
  }

  const validacao = validarPedido(corpo);
  if (!validacao.ok) return erro(validacao.erro, 400, origem);

  const ipHash = await hashIp(ipDaRequisicao(request), env.IP_SALT);

  await limparAntigos(env.DB);
  if (!(await dentroDoLimite(env.DB, ipHash))) {
    return erro(
      "Muitos pedidos desse aparelho em pouco tempo. Tente novamente daqui a pouco.",
      429,
      origem
    );
  }

  const pedido = await criarPedido(env.DB, validacao.pedido);
  await registrarEnvio(env.DB, ipHash);
  return json(pedido, 201, origem);
}

async function postLogin(request, env, origem) {
  let corpo;
  try {
    corpo = await request.json();
  } catch {
    return erro("Corpo inválido.", 400, origem);
  }
  // `JSON.parse("null")` não lança, então o try acima não pega esse caso:
  // sem esta guarda, um corpo `null` viraria TypeError e 500 numa rota aberta.
  if (!corpo || typeof corpo !== "object") {
    return erro("Corpo inválido.", 400, origem);
  }
  // Limita tentativas erradas: a senha é hash SHA-256 sem sal por decisão
  // registrada no README, cuja compensação cobre só ataque offline. Sem freio
  // aqui, adivinhação online continuaria de graça — ainda mais com o usuário
  // sendo público.
  const chave = escopoLogin(await hashIp(ipDaRequisicao(request), env.IP_SALT));
  await limparAntigos(env.DB);
  if (!(await dentroDoLimite(env.DB, chave, Date.now(), LIMITE_LOGIN))) {
    return erro("Muitas tentativas. Tente novamente daqui a pouco.", 429, origem);
  }

  if (!(await verificarLogin(env, corpo.usuario, corpo.senha))) {
    // Só a falha consome cota: quem acerta a senha nunca se autobloqueia.
    await registrarEnvio(env.DB, chave);
    return erro("Usuário ou senha incorretos.", 401, origem);
  }
  const token = await gerarToken(env.TOKEN_SECRET);
  return json({ token, expiraEm: Date.now() + VALIDADE_MS }, 200, origem);
}

async function autenticado(request, env) {
  const cabecalho = request.headers.get("Authorization") || "";
  const token = cabecalho.startsWith("Bearer ") ? cabecalho.slice(7) : "";
  return verificarToken(env.TOKEN_SECRET, token);
}

async function getAdminPedidos(request, env, origem) {
  if (!(await autenticado(request, env))) return erro("Não autorizado.", 401, origem);
  return json(await listarPedidos(env.DB, { incluirWhats: true }), 200, origem);
}

async function patchPedido(request, env, origem, id) {
  if (!(await autenticado(request, env))) return erro("Não autorizado.", 401, origem);

  let corpo;
  try {
    corpo = await request.json();
  } catch {
    return erro("Corpo inválido.", 400, origem);
  }
  if (!corpo || typeof corpo !== "object") {
    return erro("Corpo inválido.", 400, origem);
  }
  if (typeof corpo.pago !== "boolean") {
    return erro("Campo 'pago' deve ser true ou false.", 400, origem);
  }

  const pedido = await marcarPago(env.DB, id, corpo.pago);
  if (!pedido) return erro("Pedido não encontrado.", 404, origem);
  return json(pedido, 200, origem);
}

async function postInscricao(request, env, origem) {
  const corpo = await lerJson(request);
  if (!corpo) return erro("Corpo inválido.", 400, origem);

  const validacao = validarInscricao(corpo);
  if (!validacao.ok) return erro(validacao.erro, validacao.status, origem);
  const { inscricao } = validacao;

  const chave = escopoInscricao(await hashIp(ipDaRequisicao(request), env.IP_SALT));
  await limparAntigos(env.DB);
  if (!(await dentroDoLimite(env.DB, chave, Date.now(), LIMITE_INSCRICAO))) {
    return erro(
      "Muitas inscrições desse aparelho em pouco tempo. Tente novamente daqui a pouco.",
      429,
      origem
    );
  }

  const repetido = await jaInscrito(env.DB, inscricao.prova, inscricao.atletas);
  if (repetido) {
    return erro(`Esse atleta já está inscrito nessa prova: ${repetido}.`, 409, origem);
  }

  let criada;
  try {
    criada = await criarInscricao(env.DB, inscricao);
  } catch (e) {
    // Corrida entre duas inscrições iguais: o índice único segura a segunda.
    if (String(e?.message).includes("UNIQUE")) {
      return erro("Esse atleta já está inscrito nessa prova.", 409, origem);
    }
    throw e;
  }
  await registrarEnvio(env.DB, chave);
  return json(criada, 201, origem);
}

async function getAdminInscricoes(request, env, origem) {
  if (!(await autenticado(request, env))) return erro("Não autorizado.", 401, origem);
  return json(await listarInscricoes(env.DB, { admin: true }), 200, origem);
}

async function patchInscricao(request, env, origem, id) {
  if (!(await autenticado(request, env))) return erro("Não autorizado.", 401, origem);
  const corpo = await lerJson(request);
  if (!corpo) return erro("Corpo inválido.", 400, origem);
  if (typeof corpo.pago !== "boolean") {
    return erro("Campo 'pago' deve ser true ou false.", 400, origem);
  }
  const atual = await marcarInscricaoPaga(env.DB, id, corpo.pago);
  if (!atual) return erro("Inscrição não encontrada.", 404, origem);
  return json(atual, 200, origem);
}

export default {
  async fetch(request, env) {
    const origem = origemLiberada(request, env);
    const rota = new URL(request.url).pathname.replace(/\/$/, "");

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(origem) });
    }

    try {
      if (rota === "/pedidos" && request.method === "GET") {
        return json(await listarPedidos(env.DB), 200, origem);
      }
      if (rota === "/pedidos" && request.method === "POST") {
        return await postPedido(request, env, origem);
      }
      if (rota === "/inscricoes" && request.method === "GET") {
        return json(await listarInscricoes(env.DB), 200, origem);
      }
      if (rota === "/inscricoes" && request.method === "POST") {
        return await postInscricao(request, env, origem);
      }
      if (rota === "/admin/login" && request.method === "POST") {
        return await postLogin(request, env, origem);
      }
      if (rota === "/admin/pedidos" && request.method === "GET") {
        return await getAdminPedidos(request, env, origem);
      }
      if (rota === "/admin/inscricoes" && request.method === "GET") {
        return await getAdminInscricoes(request, env, origem);
      }
      const adminPedido = rota.match(/^\/admin\/pedidos\/(\d+)$/);
      if (adminPedido && request.method === "PATCH") {
        return await patchPedido(request, env, origem, Number(adminPedido[1]));
      }
      const adminInscricao = rota.match(/^\/admin\/inscricoes\/(\d+)$/);
      if (adminInscricao && request.method === "PATCH") {
        return await patchInscricao(request, env, origem, Number(adminInscricao[1]));
      }
      return erro("Rota não encontrada.", 404, origem);
    } catch (e) {
      console.error(e);
      return erro("Erro interno.", 500, origem);
    }
  },
};
