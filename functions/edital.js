// Análise de edital — regras portadas dos prompts "Leitor Objetivo de Editais RLUX" (8 perguntas)
// e "GPT 1" (extração de itens do portfólio), acrescidas dos campos que alimentam a licitação
// no sistema. A saída é estruturada (tool use), nunca texto livre.

// Famílias do portfólio e palavras-chave (padrão; o site pode mandar uma lista própria vinda de Categorias)
const FAMILIAS_PADRAO = [
  { nome: "Pilhas e baterias", termos: ["pilha", "pilhas", "bateria", "baterias", "AA", "AAA", "palito", "alcalina", "zinco", "9V", "LR20", "LR14", "LR6", "LR03", "selada", "VRLA", "12V 7Ah"] },
  { nome: "Lâmpadas", termos: ["lâmpada", "lampada", "lâmpadas", "lampadas", "LED", "bulbo", "tubular", "T8", "T5", "E27", "E14", "GU10", "MR16", "dicróica", "dicroica", "HO"] },
  { nome: "Luminárias, painéis e refletores", termos: ["refletor", "refletores", "luminária", "luminaria", "luminárias", "painel", "painéis", "paineis", "plafon", "plafond", "plafonier", "arandela", "emergência", "emergencia", "pública", "publica", "poste", "pétala", "projetor"] },
  { nome: "Bocais e soquetes", termos: ["bocal", "bocais", "soquete", "soquetes", "receptáculo", "receptaculo"] },
  { nome: "Fita isolante", termos: ["fita isolante", "fita isol"] },
  { nome: "Disjuntores, DR e DPS", termos: ["disjuntor", "disjuntores", "DR", "IDR", "diferencial residual", "DPS", "protetor de surto", "surtos", "caixa moldada", "minidisjuntor"] },
  { nome: "Fotocélulas", termos: ["fotocélula", "fotocelula", "fotocélulas", "relé fotoelétrico", "rele fotoeletrico", "fotocontrolador", "relé fotocontrolador"] },
  { nome: "Contatores", termos: ["contator", "contatores", "contatora", "minicontator", "relé térmico", "rele termico"] },
  { nome: "Plugs e tomadas industriais", termos: ["plug industrial", "tomada industrial", "conector industrial", "acoplador", "IEC60309", "IEC 60309", "Steck", "2P+T", "3P+T", "3P+N+T"] },
  { nome: "Barramentos", termos: ["barramento", "barramentos", "pente", "barra de neutro", "barra de terra", "trilho DIN", "protetor de barramento", "conector de barramento"] },
];

const NAO_LOCALIZADO = "Não localizado de forma expressa no edital/anexos disponibilizados.";

const PROMPTS_PADRAO = require("./prompts-padrao.json");
const CAUDA_ANALISE = "\n\nResponda SOMENTE chamando a ferramenta registrar_analise. Textos em português do Brasil.";
const CAUDA_CASAR = "\n\nResponda SOMENTE chamando a ferramenta registrar_correspondencia, com uma entrada para CADA item recebido, na mesma ordem.";
const LIMITE_PROMPT = 30000;
const textoPrompt = (custom, padrao) => (typeof custom === "string" && custom.trim().length > 50 ? custom.slice(0, LIMITE_PROMPT) : padrao);

// custom: texto editado em Parâmetros → Prompts da IA (opcional). Marcadores {{familias}} e {{naoLocalizado}} são substituídos.
function systemPrompt(familias, custom) {
  const lista = familias.map((f) => `- ${f.nome}: ${f.termos.join(", ")}`).join("\n");
  return textoPrompt(custom, PROMPTS_PADRAO.analise).replaceAll("{{familias}}", lista).replaceAll("{{naoLocalizado}}", NAO_LOCALIZADO) + CAUDA_ANALISE;
}

const TOOL = {
  name: "registrar_analise",
  description: "Registra a análise estruturada do edital.",
  input_schema: {
    type: "object",
    required: ["itens", "resumo", "documentacaoEspecial", "observacoes"],
    properties: {
      itens: {
        type: "array",
        items: {
          type: "object", required: ["item", "descricao", "familia"],
          properties: {
            item: { type: "string" }, lote: { type: "string" }, descricao: { type: "string", description: "Especificação essencial, no máximo 200 caracteres" }, unidade: { type: "string" },
            quantidade: { type: "number" }, precoReferencia: { type: "number" },
            exclusivoMeEpp: { type: "string", description: "exclusivo, cota reservada, ampla ou vazio" }, marcaReferencia: { type: "string" },
            aceitaSimilar: { type: "boolean" }, familia: { type: "string" }, pagina: { type: "integer" },
          },
        },
      },
      resumo: {
        type: "object",
        required: ["orgao", "numero", "municipio", "estado", "validadeProposta", "exigeAmostra", "entrega", "garantiaContratual"],
        properties: {
          orgao: { type: "string" }, uasg: { type: "string" }, cnpj: { type: "string", description: "CNPJ do órgão, se constar" }, contatos: { type: "array", description: "Contatos do setor de licitações/pregoeiro citados no edital", items: { type: "object", properties: { nome: { type: "string" }, cargo: { type: "string" }, email: { type: "string" }, telefone: { type: "string" } } } }, modalidade: { type: "string" }, numero: { type: "string", description: "Só o número, ex.: 009/2026" },
          municipio: { type: "string" }, estado: { type: "string", description: "UF" },
          validadeProposta: { type: "string" }, validadeBase: { type: "string", description: "cláusula e página" },
          exigeAmostra: { type: "string", description: "Sim/Não + condição" }, amostraBase: { type: "string" },
          entrega: { type: "string", description: "Cidade/UF do local de entrega" }, multiplosEnderecos: { type: "boolean" }, entregaDetalhe: { type: "string", description: "Uma frase sobre os locais, se forem vários" }, entregaBase: { type: "string" },
          garantiaContratual: { type: "string", description: "Sim/Não + percentual" }, garantiaBase: { type: "string" },
          dataSessao: { type: "string", description: "AAAA-MM-DD" }, horaSessao: { type: "string" }, portal: { type: "string", description: "Plataforma eletrônica onde a disputa ocorre, como escrito no edital (ex.: Compras.gov.br, BLL, BNC, Portal de Compras Públicas, Licitanet, Licitar Digital, BEC, Comprasnet). Vazio se não constar." }, srp: { type: "boolean" }, valorEstimado: { type: "string" }, criterioJulgamento: { type: "string" },
        },
      },
      documentacaoEspecial: {
        type: "array",
        items: { type: "object", required: ["documento", "fase"], properties: { documento: { type: "string" }, fase: { type: "string" }, clausula: { type: "string" }, pagina: { type: "integer" } } },
      },
      observacoes: { type: "array", items: { type: "string" }, description: "No máximo 3: ambiguidades ou conflitos entre anexos" },
    },
  },
};

// Auditoria por código: termos de família presentes no texto sem item correspondente
function auditoria(paginas, itens, familias) {
  const pend = [];
  for (const f of familias) {
    if (itens.some((i) => (i.familia || "").toLowerCase() === f.nome.toLowerCase())) continue;
    const termosLongos = f.termos.filter((t) => t.length >= 5); // evita falsos positivos (DR, AA, LED em "lido")
    for (let p = 0; p < paginas.length; p++) {
      const txt = paginas[p].toLowerCase();
      const t = termosLongos.find((x) => txt.includes(x.toLowerCase()));
      if (t) { pend.push({ familia: f.nome, termo: t, pagina: p + 1 }); break; }
    }
  }
  return pend;
}

module.exports = { FAMILIAS_PADRAO, NAO_LOCALIZADO, systemPrompt, TOOL, auditoria };

// ---------- Etapa C: correspondência item do edital → produto RLUX (papel do "GPT 2") ----------
function systemPromptCasar(regras, custom) {
  const padroes = (regras?.padroes || []).map((p) => `- [${p.familia}] ${p.regra}`).join("\n") || "- (nenhuma regra cadastrada)";
  const equiv = (regras?.equivalencias || []).map((q) => `- "${q.termoEdital}" = "${q.termoBase}"`).join("\n") || "- (nenhuma)";
  return textoPrompt(custom, PROMPTS_PADRAO.casar).replaceAll("{{padroes}}", padroes).replaceAll("{{equivalencias}}", equiv) + CAUDA_CASAR;
}
const TOOL_CASAR = {
  name: "registrar_correspondencia",
  description: "Registra, para cada item do edital, o produto RLUX escolhido (ou nenhum).",
  input_schema: {
    type: "object", required: ["itens"],
    properties: { itens: { type: "array", items: { type: "object", required: ["item", "produtoId", "confianca", "justificativa"],
      properties: { item: { type: "string", description: "Exatamente o texto após ITEM no cabeçalho recebido (ex.: \"37\"), sem prefixos" }, produtoId: { type: "string", description: "id do candidato escolhido, ou vazio" }, confianca: { type: "string", enum: ["alta", "media", "baixa", "nenhuma"] }, justificativa: { type: "string" }, observacao: { type: "string", description: "conversão de embalagem ou ressalva" }, alternativas: { type: "array", items: { type: "string" }, description: "até 2 ids de outros candidatos plausíveis" } } } } },
  },
};
module.exports.systemPromptCasar = systemPromptCasar;
module.exports.TOOL_CASAR = TOOL_CASAR;

// ---------- Declarações exigidas no edital ----------
const CAUDA_DECL = "\n\nResponda SOMENTE chamando a ferramenta registrar_declaracoes.";
function systemPromptDeclaracoes(empresa, custom, certame) {
  const lista = (o) => Object.entries(o || {}).filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`).join("\n") || "- (não informado)";
  return textoPrompt(custom, PROMPTS_PADRAO.declaracoes).replaceAll("{{empresa}}", lista(empresa)).replaceAll("{{certame}}", lista(certame)) + CAUDA_DECL;
}
const TOOL_DECL = {
  name: "registrar_declaracoes", description: "Registra as declarações exigidas pelo edital, já preenchidas.",
  input_schema: { type: "object", required: ["declaracoes"], properties: {
    declaracoes: { type: "array", items: { type: "object", required: ["titulo", "texto"], properties: {
      titulo: { type: "string" }, referencia: { type: "string" }, fase: { type: "string", enum: ["proposta", "habilitacao", "contratacao", "outra"] }, destinatario: { type: "string" },
      texto: { type: "string" }, pendencias: { type: "array", items: { type: "string" } }, quemAssina: { type: "string", enum: ["representante", "contador"] }, forma: { type: "string", enum: ["documento", "sistema"], description: "documento = arquivo/papel assinado; sistema = marcada em campo próprio do portal" } } } },
    observacoes: { type: "string" } } },
};
module.exports.systemPromptDeclaracoes = systemPromptDeclaracoes;
module.exports.TOOL_DECL = TOOL_DECL;

// ---------- Checklist de habilitação ----------
const CAUDA_HAB = "\n\nResponda SOMENTE chamando a ferramenta registrar_habilitacao.";
function systemPromptHabilitacao(custom, certame) {
  const lista = (o) => Object.entries(o || {}).filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`).join("\n") || "- (não informado)";
  return textoPrompt(custom, PROMPTS_PADRAO.habilitacao).replaceAll("{{certame}}", lista(certame)) + CAUDA_HAB;
}
const TOOL_HAB = {
  name: "registrar_habilitacao", description: "Registra as exigências de habilitação e providências do edital.",
  input_schema: { type: "object", required: ["exigencias"], properties: {
    exigencias: { type: "array", items: { type: "object", required: ["tipo", "nome", "descricao", "referencia", "natureza", "modelo"], properties: {
      tipo: { type: "string", enum: ["juridica", "fiscal", "tecnica", "economica", "providencia"] },
      nome: { type: "string", description: "Nome curto (ex.: Certidão negativa de falência)" }, descricao: { type: "string", description: "Texto fiel do edital, resumido" },
      referencia: { type: "string", description: "item/cláusula e página, ex.: item 9.4.3 · p. 16" },
      prazoEmissaoDias: { type: "integer", description: "Prazo máximo de emissão em dias, só quando o edital fixa" },
      condicao: { type: "string", description: "Quantitativo mínimo, índices, percentuais, valores ou regra especial; vazio se não houver" },
      natureza: { type: "string", enum: ["documento", "providencia"] },
      modelo: { type: "string", enum: ["cnd_federal", "crf_fgts", "cndt", "cnd_estadual", "cnd_municipal", "sicaf", "falencia", "balanco", "contrato_social", "cnpj", "inscricao_estadual", "alvara", "simples", "atestado", "procuracao", "doc_socio", "cnj_improbidade", "cgu_correcional", "consulta_consolidada", "certificado_produto", "catalogo", "outro"] },
      quando: { type: "string", description: "Momento: com a proposta, na habilitação, após a vitória, na contratação" } } } },
    observacoes: { type: "string" } } },
};
module.exports.systemPromptHabilitacao = systemPromptHabilitacao;
module.exports.TOOL_HAB = TOOL_HAB;

// ---------- Auditoria do concorrente / recurso ----------
const CAUDA_REC = "\n\nResponda SOMENTE chamando a ferramenta registrar_auditoria.";
function systemPromptRecurso(custom, ctx) {
  const lista = (o) => Object.entries(o || {}).filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`).join("\n") || "- (não informado)";
  const itens = (ctx.itens || []).map((it) => `- Item ${it.item}${it.lote ? ` (lote ${it.lote})` : ""}: ${it.descricao}${it.qtd ? ` — qtd ${it.qtd} ${it.unidade || ""}` : ""}${it.referencia ? ` [${it.referencia}]` : ""}`).join("\n") || "- (não informados)";
  const hab = (ctx.habilitacao || []).map((x) => `- [${x.tipo}] ${x.nome}${x.condicao ? ` — ${x.condicao}` : ""}${x.prazoEmissaoDias ? ` — emitido há no máx. ${x.prazoEmissaoDias} dias` : ""} (${x.referencia || "s/ ref."})`).join("\n") || "- (checklist não extraído — use os trechos do edital)";
  return textoPrompt(custom, PROMPTS_PADRAO.recurso).replaceAll("{{papel}}", ctx.papel === "recorrida" ? "a RLUX é a RECORRIDA: defenda a classificação/habilitação da RLUX e rebata as alegações do concorrente" : "a RLUX é a RECORRENTE: busca a desclassificação/inabilitação do concorrente").replaceAll("{{certame}}", lista(ctx.certame)).replaceAll("{{concorrente}}", lista(ctx.concorrente)).replaceAll("{{itens}}", itens).replaceAll("{{habilitacao}}", hab) + CAUDA_REC;
}
const TOOL_REC = {
  name: "registrar_auditoria", description: "Registra a auditoria dos documentos do concorrente e as peças recursais.",
  input_schema: { type: "object", required: ["pontos", "resumo", "intencao", "razoes"], properties: {
    pontos: { type: "array", items: { type: "object", required: ["area", "exigencia", "resultado", "solidez"], properties: {
      area: { type: "string", enum: ["proposta", "especificacao", "habilitacao", "declaracoes", "providencia"] },
      exigencia: { type: "string" }, referenciaEdital: { type: "string" }, evidencia: { type: "string", description: "documento do concorrente e página, e o que consta" },
      resultado: { type: "string", enum: ["atendeu", "nao_atendeu", "duvida"] }, solidez: { type: "string", enum: ["insanavel", "formal", "duvida", "ok"] },
      fundamento: { type: "string", description: "dispositivo legal / cláusula aplicável" }, item: { type: "string", description: "item/lote a que se refere, se houver" } } } },
    resumo: { type: "string", description: "3 a 6 linhas: há base para recurso? quais falhas pesam?" },
    recomendacao: { type: "string", enum: ["recorrer", "pedir_diligencia", "nao_recorrer"] },
    intencao: { type: "string" }, razoes: { type: "string" },
    documentosFaltantes: { type: "array", items: { type: "string" }, description: "documentos do concorrente que não foram enviados e fariam diferença" } } },
};
module.exports.systemPromptRecurso = systemPromptRecurso;
module.exports.TOOL_REC = TOOL_REC;
