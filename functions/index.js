// Funções de servidor do Rlux Licitações.
// A chave da API da Anthropic fica no Secret Manager (ANTHROPIC_API_KEY) e nunca chega ao navegador.
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { setGlobalOptions } = require("firebase-functions/v2");
const admin = require("firebase-admin");
const Anthropic = require("@anthropic-ai/sdk");
const { PDFParse } = require("pdf-parse");
const { execFile } = require("child_process"); const fs = require("fs"); const os = require("os"); const path = require("path");
const { FAMILIAS_PADRAO, NAO_LOCALIZADO, systemPrompt, TOOL, auditoria, systemPromptHabilitacao, TOOL_HAB, systemPromptRecurso, TOOL_REC } = require("./edital.js");

admin.initializeApp({ storageBucket: "rlux-licitacoes.firebasestorage.app" });
setGlobalOptions({ region: "southamerica-east1", maxInstances: 5 });
const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");

const MODELO_PADRAO = "claude-haiku-5-5";
const MAX_PDF_MB = 30;

// Lista imagens grandes por página num processo filho com tempo e memória limitados (ver figuras.js).
function listarFiguras(buffer) {
  return new Promise((resolve) => {
    const tmp = path.join(os.tmpdir(), `fig-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`);
    try { fs.writeFileSync(tmp, buffer); } catch (e) { console.warn("figuras: tmp", e.message); return resolve([]); }
    const fim = (r, why) => { try { fs.unlinkSync(tmp); } catch {} if (why) console.warn("figuras:", why); resolve(r); };
    let saida = ""; let morto = "";
    const ch = execFile(process.execPath, ["--max-old-space-size=256", path.join(__dirname, "figuras.js"), tmp], { timeout: 12000, killSignal: "SIGKILL", maxBuffer: 4e6 }, (err) => {
      clearInterval(vigia);
      if (err || morto) return fim([], morto || (err.killed ? "tempo esgotado (12s) — segue sem figuras" : err.message.slice(0, 200)));
      try { resolve(JSON.parse(saida || "[]")); } catch (e) { return fim([], "saída inválida"); } fim(null);
    });
    ch.stdout.on("data", (d) => { saida += d; });
    // vigia de memória: pdf.js explode em alguns PDFs (2 GB em segundos) e derruba a instância — mata o filho acima de 300 MB
    const vigia = setInterval(() => { try { const m = /VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${ch.pid}/status`, "utf8")); if (m && +m[1] > 300 * 1024) { morto = `memória do leitor de figuras passou de 300 MB (${Math.round(+m[1] / 1024)} MB) — segue sem figuras`; ch.kill("SIGKILL"); } } catch {} }, 150);
  });
}

// Páginas cujo texto, tirando linhas repetidas em muitas páginas (timbre, rodapé) e números de página, tem menos de 150 caracteres:
// o conteúdo real está em imagem (tabela de itens colada como figura). Complementa a listagem de imagens, que falha em alguns PDFs.
function paginasQuaseVazias(paginas) {
  const linhas = paginas.map((t) => t.split(/\n+/).map((l) => l.trim().replace(/\s+/g, " ")).filter((l) => l.length > 3));
  const freq = {}; linhas.forEach((ls) => new Set(ls).forEach((l) => { freq[l] = (freq[l] || 0) + 1; }));
  const n = paginas.length; const boiler = (l) => freq[l] >= Math.max(3, n * 0.3) || /^\d{1,3}$/.test(l) || /^(p[áa]gina\s*)?\d+\s*(de|\/)\s*\d+$/i.test(l);
  return linhas.map((ls, i) => (ls.filter((l) => !boiler(l)).join(" ").length < 150 ? i + 1 : null)).filter(Boolean);
}

// Texto por página (modo econômico: a IA recebe texto, não o PDF). Páginas sem texto (escaneadas)
// são renderizadas como imagem só quando necessário.
async function lerPdf(buffer, { comImagens = true } = {}) {
  const parser = new PDFParse({ data: buffer });
  try {
    const r = await parser.getText();
    const paginas = (r.pages || []).map((pg) => (pg.text || "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim());
    const semTexto = paginas.map((t, i) => (t.length < 80 ? i + 1 : null)).filter(Boolean);
    // páginas "quase vazias": só cabeçalho/rodapé repetido + número de página → o conteúdo (tabela de itens) é imagem
    const quaseVazias = paginasQuaseVazias(paginas).filter((n) => !semTexto.includes(n));
    // páginas com texto mas que trazem uma imagem grande (tabela de itens colada como figura, print do sistema etc.)
    let comFigura = [];
    if (comImagens) { // páginas com texto que trazem uma figura grande (tabela de itens colada como imagem)
      const figs = await listarFiguras(buffer); // processo separado: pdf.js trava e estoura memória em alguns PDFs escaneados
      const rep = {}; figs.forEach((pg) => { new Set(pg.i.map(([w, h]) => `${w}x${h}`)).forEach((k) => { rep[k] = (rep[k] || 0) + 1; }); }); // timbre/marca-d'água repetido
      comFigura = figs.filter((pg) => pg.i.some(([w, h]) => w >= 400 && h >= 200 && rep[`${w}x${h}`] < 3)).map((pg) => pg.p).filter((n) => !semTexto.includes(n) && !quaseVazias.includes(n));
    }
    comFigura = [...quaseVazias, ...comFigura];
    let imagens = [];
    const comLimite = (prom, ms, rotulo) => Promise.race([prom, new Promise((_, rej) => setTimeout(() => rej(new Error(`${rotulo}: tempo esgotado (${ms / 1000}s)`)), ms))]);
    const renderizar = comImagens ? [...semTexto, ...comFigura].slice(0, 20) : []; // limite para não explodir o custo
    if (renderizar.length) {
      try { const sc = await comLimite(parser.getScreenshot({ partial: renderizar, desiredWidth: 1200, imageDataUrl: false }), 90000, "screenshot"); imagens = (sc.pages || []).map((pg) => ({ pagina: pg.pageNumber, png: Buffer.from(pg.data).toString("base64"), figura: comFigura.includes(pg.pageNumber) })); }
      catch (e) { console.warn("screenshot falhou", e.message); }
    }
    return { paginas, semTexto, comFigura, imagens };
  } finally { await parser.destroy().catch(() => {}); }
}

exports.analisarEdital = onCall({ secrets: [ANTHROPIC_API_KEY], memory: "2GiB", timeoutSeconds: 540, cors: true, invoker: "public" }, async (req) => {
  try { return await analisar(req); }
  catch (e) { if (e instanceof HttpsError) throw e; console.error("analisarEdital:", e); throw new HttpsError("internal", `Erro no servidor: ${e.message || e}`, { etapa: e.etapa || "" }); }
});

const escolherModelo = (m) => ["claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5"].includes(m) ? m : MODELO_PADRAO;

async function analisar(req) {
  if (!req.auth) throw new HttpsError("unauthenticated", "Faça login para analisar editais.");
  const { arquivos, familias, prompt } = req.data || {}; const modelo = escolherModelo(req.data?.modelo);
  if (!Array.isArray(arquivos) || !arquivos.length) throw new HttpsError("invalid-argument", "Envie ao menos um PDF.");
  if (arquivos.length > 4) throw new HttpsError("invalid-argument", "No máximo 4 PDFs por análise.");

  // Baixa os PDFs do Storage (o site já os enviou para anexos/editais/{id}/)
  const bucket = admin.storage().bucket();
  const docs = [];
  for (const a of arquivos) {
    if (typeof a.path !== "string" || !a.path.startsWith("anexos/editais/")) throw new HttpsError("invalid-argument", "Caminho de arquivo inválido.");
    let buf; try { [buf] = await bucket.file(a.path).download(); } catch (e) { e.etapa = "download"; e.message = `não consegui ler ${a.path} do Storage: ${e.message}`; throw e; }
    if (buf.length > MAX_PDF_MB * 1024 * 1024) throw new HttpsError("invalid-argument", `${a.nome || a.path}: acima de ${MAX_PDF_MB} MB.`);
    let lido = { paginas: [], semTexto: [], imagens: [] }, falhou = false;
    try { lido = await lerPdf(buf); } catch (e) { console.warn("pdf-parse falhou", a.path, e.message); falhou = true; }
    docs.push({ nome: a.nome || a.path.split("/").pop(), buf, ...lido, falhou });
  }
  const fams = Array.isArray(familias) && familias.length ? familias : FAMILIAS_PADRAO;
  const todasPaginas = docs.flatMap((d) => d.paginas);
  const semTexto = docs.map((d) => ({ nome: d.nome, paginas: d.paginas.length, semTexto: d.semTexto.length, modo: d.falhou || (d.paginas.length && d.semTexto.length > d.paginas.length * 0.5) ? "pdf" : "texto" }));

  const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY.value(), maxRetries: 1, timeout: 480000 });
  const content = [];
  docs.forEach((d, i) => {
    const info = semTexto[i];
    if (info.modo === "pdf") { // PDF escaneado ou ilegível: manda o arquivo inteiro (mais caro, mas é o único jeito)
      content.push({ type: "text", text: `Documento ${i + 1}: ${d.nome} (PDF sem texto extraível — lido por imagem)` });
      content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: d.buf.toString("base64") }, title: d.nome });
      return;
    }
    const texto = d.paginas.map((t, k) => `--- Documento ${i + 1}: ${d.nome} — página ${k + 1} ---\n${t || "[página sem texto]"}`).join("\n\n");
    content.push({ type: "text", text: texto });
    d.imagens.forEach((img) => { content.push({ type: "text", text: img.figura ? `Documento ${i + 1}, página ${img.pagina} (imagem da página — contém figura/tabela que não está no texto acima; leia os itens, quantidades e códigos dela):` : `Documento ${i + 1}, página ${img.pagina} (imagem — página sem texto):` }); content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: img.png } }); });
  });
  // Sem cache de prompt: cada chamada lê o edital uma única vez e gravar cache custa 25% a mais sem reaproveitamento.
  content.push({ type: "text", text: "Analise os documentos acima (o número da página está no marcador de cada trecho) e registre a análise completa com a ferramenta registrar_analise." });

  const t0 = Date.now();
  let resp;
  try {
    resp = await client.messages.stream({
      model: modelo, max_tokens: 48000, system: systemPrompt(fams, prompt),
      tools: [TOOL], tool_choice: { type: "auto" },
      messages: [{ role: "user", content }],
    }).finalMessage();
  } catch (e) {
    console.error("Anthropic:", e);
    throw new HttpsError("internal", `Falha na IA: ${e.status || ""} ${e.message || e}`);
  }
  const uso = resp.usage || {};
  const textoLivre = (resp.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  const thinkingChars = (resp.content || []).filter((c) => c.type === "thinking").reduce((a, c) => a + (c.thinking || "").length, 0);
  console.log("analisar: blocos", (resp.content || []).map((c) => c.type).join(","), "thinkingChars", thinkingChars, "textoLivre", textoLivre.length, "stop", resp.stop_reason, "saida", uso.output_tokens, "itens", ((resp.content || []).find((c) => c.type === "tool_use")?.input?.itens || []).length);
  const bloco = (resp.content || []).find((c) => c.type === "tool_use");
  let r = bloco?.input;
  if (!r) { // modelo respondeu em texto: tenta extrair o JSON
    const m = textoLivre.match(/\{[\s\S]*\}/); try { r = m ? JSON.parse(m[0]) : null; } catch { r = null; }
    if (!r) throw new HttpsError("internal", "A IA não devolveu a análise estruturada. Início da resposta: " + textoLivre.slice(0, 300));
  }
  let complemento = null; let continuacoes = 0;
  // Resposta cortada no limite (itens vêm primeiro): continua a lista de onde parou e/ou pede o resumo em chamadas seguintes
  if (resp.stop_reason === "max_tokens") {
    r.itens = (r.itens || []).filter((i) => i && i.descricao); // o último item pode ter vindo pela metade
    let stop = "max_tokens";
    for (let k = 0; k < 3 && stop === "max_tokens"; k++) {
      const ult = r.itens[r.itens.length - 1]; const temResumo = !!(r.resumo && r.resumo.orgao);
      const pedido = ult
        ? `A resposta anterior foi cortada no limite. Já estão registrados ${r.itens.length} itens — o último foi o item "${ult.item}" (página ${ult.pagina || "?"}): ${String(ult.descricao || "").slice(0, 80)}. Continue a PARTE 3 APENAS com os itens que vêm DEPOIS desse na lista do edital (não repita nenhum já registrado)${temResumo ? ", e envie o resumo como objeto vazio {}" : ", e registre também o resumo (PARTE 1), a documentação especial (PARTE 2) e as observações"}. Seja econômico: descrições com no máximo 120 caracteres.`
        : "A resposta anterior foi cortada no limite antes de registrar itens. Registre a PARTE 3 (itens) de forma econômica — descrições com no máximo 120 caracteres — e depois o resumo (PARTE 1), a documentação especial (PARTE 2) e as observações.";
      try {
        const content2 = content.slice(0, -1).concat([{ type: "text", text: pedido + " Use a ferramenta registrar_analise." }]);
        const resp2 = await client.messages.stream({ model: modelo, max_tokens: 32000, system: systemPrompt(fams, prompt), tools: [TOOL], tool_choice: { type: "auto" }, messages: [{ role: "user", content: content2 }] }).finalMessage();
        continuacoes++; stop = resp2.stop_reason; const u2 = resp2.usage || {}; complemento = complemento ? { input_tokens: (complemento.input_tokens || 0) + (u2.input_tokens || 0), output_tokens: (complemento.output_tokens || 0) + (u2.output_tokens || 0) } : u2;
        const r2 = (resp2.content || []).find((c) => c.type === "tool_use")?.input; if (!r2) break;
        const vistos = new Set(r.itens.map((i) => String(i.item))); const novos = (r2.itens || []).filter((i) => i && i.descricao && !vistos.has(String(i.item)));
        console.log("analisar: continuação", k + 1, "stop", stop, "novos itens", novos.length, "saida", u2.output_tokens);
        r.itens = r.itens.concat(stop === "max_tokens" ? novos.slice(0, -1) : novos);
        if (r2.resumo && r2.resumo.orgao) r.resumo = r2.resumo; if (r2.documentacaoEspecial && r2.documentacaoEspecial.length) r.documentacaoEspecial = r2.documentacaoEspecial; if (r2.observacoes) r.observacoes = [r.observacoes, r2.observacoes].filter(Boolean).join(" ");
        if (!novos.length && (r.resumo && r.resumo.orgao)) break;
      } catch (e) { console.warn("continuação falhou", e.message); break; }
    }
  }

  r.resumo = r.resumo || {};
  ["validadeProposta", "exigeAmostra", "entrega", "garantiaContratual"].forEach((k) => { if (!r.resumo[k]) r.resumo[k] = NAO_LOCALIZADO; });
  r.itens = (r.itens || []).map((i) => ({ ...i, item: String(i.item ?? "") }));
  r.auditoria = auditoria(todasPaginas, r.itens, fams);
  r.documentos = semTexto;
  const c2 = complemento || {};
  r.meta = { modelo: resp.model, tokensEntrada: (uso.input_tokens || 0) + (c2.input_tokens || 0), tokensSaida: (uso.output_tokens || 0) + (c2.output_tokens || 0), tokensCache: (uso.cache_read_input_tokens || 0) + (uso.cache_creation_input_tokens || 0) + (c2.cache_read_input_tokens || 0) + (c2.cache_creation_input_tokens || 0), segundos: Math.round((Date.now() - t0) / 1000), paginas: todasPaginas.length, stopReason: resp.stop_reason, complementoResumo: !!complemento, continuacoes, textoLivre: textoLivre.length };
  return r;
}

// Etapa C — casa itens do edital com produtos do cadastro. O site manda, por item, os candidatos já filtrados.
const { systemPromptCasar, TOOL_CASAR } = require("./edital.js");
exports.casarItens = onCall({ secrets: [ANTHROPIC_API_KEY], memory: "512MiB", timeoutSeconds: 300, cors: true, invoker: "public" }, async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Faça login para usar a IA.");
  const { itens, regras, prompt } = req.data || {};
  if (!Array.isArray(itens) || !itens.length) throw new HttpsError("invalid-argument", "Nenhum item para casar.");
  if (itens.length > 60) throw new HttpsError("invalid-argument", "No máximo 60 itens por chamada.");
  const modelo = ["claude-sonnet-5-5", "claude-haiku-5-5"].includes(req.data?.modelo) ? req.data.modelo : MODELO_PADRAO;
  const texto = itens.map((it, i) => `ITEM ${it.item} (${i + 1}/${itens.length})\nDescrição no edital: ${it.descricao}\nUnidade: ${it.unidade || "—"} · Quantidade: ${it.quantidade ?? "—"}${it.marcaReferencia ? ` · Marca de referência: ${it.marcaReferencia}` : ""}\nCANDIDATOS:\n${(it.candidatos || []).map((c) => `  - id=${c.id} | ${c.nome}${c.descricaoTecnica ? ` | ${c.descricaoTecnica}` : ""}${c.tecnico ? ` | ${c.tecnico}` : ""}${c.unidade ? ` | un: ${c.unidade}` : ""}${c.custo ? ` | custo R$ ${Number(c.custo).toFixed(2)}` : ""}${c.preferido ? " | PREFERIDO" : ""}`).join("\n") || "  (nenhum candidato na família)"}`).join("\n\n");
  const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY.value(), maxRetries: 1, timeout: 480000 });
  const t0 = Date.now();
  let resp;
  try {
    resp = await client.messages.stream({ model: modelo, max_tokens: 12000, system: systemPromptCasar(regras, prompt), tools: [TOOL_CASAR], tool_choice: { type: "auto" }, messages: [{ role: "user", content: texto + "\n\nRegistre a correspondência de todos os itens com a ferramenta registrar_correspondencia." }] }).finalMessage();
  } catch (e) { console.error("Anthropic:", e); throw new HttpsError("internal", `Falha na IA: ${e.status || ""} ${e.message || e}`); }
  const bloco = (resp.content || []).find((c) => c.type === "tool_use"); let r = bloco?.input;
  if (!r) { const txt = (resp.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n"); const m = txt.match(/\{[\s\S]*\}/); try { r = m ? JSON.parse(m[0]) : null; } catch { r = null; } if (!r) throw new HttpsError("internal", resp.stop_reason === "max_tokens" ? "A resposta da IA foi cortada no limite — envie menos itens por vez." : "A IA não devolveu a correspondência estruturada."); }
  const uso = resp.usage || {};
  console.log("casarItens:", itens.length, "itens, stop", resp.stop_reason, "saida", uso.output_tokens, "devolvidos", (r.itens || []).length);
  return { itens: r.itens || [], meta: { modelo: resp.model, tokensEntrada: (uso.input_tokens || 0) + (uso.cache_read_input_tokens || 0) + (uso.cache_creation_input_tokens || 0), tokensSaida: uso.output_tokens || 0, segundos: Math.round((Date.now() - t0) / 1000), stopReason: resp.stop_reason } };
});

// Seleciona, sem IA, as páginas que podem conter declarações (ou a exigência delas) + 1 página de contexto de cada lado.
// Se o filtro deixar passar quase tudo, manda tudo (sem perda); se cortar demais, garante ao menos as páginas com "declar".
const RE_FORTE = /declara[çc][ãa]o|declaro|declaramos|declarante/i;
const RE_SECAO = /(documenta[çc][ãa]o|documentos?)\s+(de|para|relativ[ao]s?\s+[àa])\s+habilita|^\s*(\d+[.\d]*\s*[-–.]?\s*)?da\s+habilita[çc][ãa]o|habilita[çc][ãa]o\s+jur[íi]dica|qualifica[çc][ãa]o\s+(t[ée]cnica|econ[ôo]mico)/im;
const RE_ANEXO_INICIO = /^\s*anexo\s+[ivxlc\d]+/i;
const RE_HAB = /habilita[çc][ãa]o|qualifica[çc][ãa]o|certid[ãa]o|regularidade\s+fiscal|atestado|balan[çc]o|capital\s+social|patrim[ôo]nio\s+l[íi]quido|fal[êe]ncia|recupera[çc][ãa]o\s+judicial|inmetro|amostra|visita\s+t[ée]cnica|credenciamento|sicaf/i;
function paginasHabilitacao(paginas) {
  const sel = new Set([0, 1].filter((k) => k < paginas.length));
  paginas.forEach((t, k) => { const txt = t || ""; if (RE_SECAO.test(txt) || (txt.match(RE_HAB) || []).length && (txt.match(new RegExp(RE_HAB.source, "gi")) || []).length >= 3) { sel.add(k); if (k + 1 < paginas.length) sel.add(k + 1); } });
  if (sel.size >= paginas.length * 0.8) return paginas.map((_, k) => k);
  return [...sel].sort((a, b) => a - b);
}
function paginasDeclaracoes(paginas) {
  const sel = new Set([0, 1].filter((k) => k < paginas.length)); // capa e preâmbulo sempre
  paginas.forEach((t, k) => {
    const txt = t || ""; const inicio = txt.slice(0, 400);
    if (RE_FORTE.test(txt) || RE_SECAO.test(txt) || RE_ANEXO_INICIO.test(inicio)) { sel.add(k); if (k + 1 < paginas.length && RE_FORTE.test(txt)) sel.add(k + 1); }
  });
  if (sel.size >= paginas.length * 0.8) return paginas.map((_, k) => k); // filtro inútil → manda tudo
  return [...sel].sort((a, b) => a - b);
}

// Declarações: relê os mesmos PDFs já guardados no Storage e devolve as declarações preenchidas
const { systemPromptDeclaracoes, TOOL_DECL } = require("./edital.js");
exports.extrairDeclaracoes = onCall({ secrets: [ANTHROPIC_API_KEY], memory: "1GiB", timeoutSeconds: 540, cors: true, invoker: "public" }, async (req) => {
  try {
    if (!req.auth) throw new HttpsError("unauthenticated", "Faça login para usar a IA.");
    const { arquivos, empresa, prompt, certame } = req.data || {}; const modelo = escolherModelo(req.data?.modelo);
    if (!Array.isArray(arquivos) || !arquivos.length) throw new HttpsError("invalid-argument", "A análise não tem os PDFs guardados; analise o edital novamente.");
    if (arquivos.length > 4) throw new HttpsError("invalid-argument", "No máximo 4 PDFs.");
    const bucket = admin.storage().bucket(); const content = []; let paginasTotal = 0, paginasEnviadas = 0;
    for (let i = 0; i < arquivos.length; i++) {
      const a = arquivos[i]; if (typeof a.path !== "string" || !a.path.startsWith("anexos/editais/")) throw new HttpsError("invalid-argument", "Caminho de arquivo inválido.");
      let buf; try { [buf] = await bucket.file(a.path).download(); } catch (e) { throw new HttpsError("not-found", `Não encontrei ${a.nome || a.path} no Storage (os PDFs da análise podem ter sido apagados).`); }
      let lido = { paginas: [], semTexto: [], imagens: [] }, falhou = false; try { lido = await lerPdf(buf, { comImagens: false }); } catch (e) { falhou = true; }
      const nome = a.nome || a.path.split("/").pop();
      if (falhou || (lido.paginas.length && lido.semTexto.length > lido.paginas.length * 0.5)) { content.push({ type: "text", text: `Documento ${i + 1}: ${nome} (lido por imagem)` }); content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") }, title: nome }); continue; }
      const sel = paginasDeclaracoes(lido.paginas); paginasTotal += lido.paginas.length; paginasEnviadas += sel.length;
      content.push({ type: "text", text: sel.map((k) => `--- Documento ${i + 1}: ${nome} — página ${k + 1} ---\n${lido.paginas[k] || "[página sem texto]"}`).join("\n\n") || `--- Documento ${i + 1}: ${nome} — nenhuma página com menção a declarações ---` });
      lido.imagens.forEach((img) => { content.push({ type: "text", text: `Documento ${i + 1}, página ${img.pagina} (imagem):` }); content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: img.png } }); });
    }
    content.push({ type: "text", text: `Os trechos acima são as páginas dos documentos que mencionam declarações, habilitação ou anexos (${paginasEnviadas} de ${paginasTotal} páginas; o número da página está no marcador). Localize todas as declarações exigidas da licitante e registre-as preenchidas com a ferramenta registrar_declaracoes.` });
    const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY.value(), maxRetries: 1, timeout: 420000 }); const t0 = Date.now();
    console.log("extrairDeclaracoes: paginas", paginasEnviadas, "de", paginasTotal);
    let resp;
    try { resp = await client.messages.stream({ model: modelo, max_tokens: 14000, system: systemPromptDeclaracoes(empresa, prompt, certame), tools: [TOOL_DECL], tool_choice: { type: "auto" }, messages: [{ role: "user", content }] }).finalMessage(); }
    catch (e) { console.error("Anthropic:", e); throw new HttpsError("internal", `Falha na IA: ${e.status || ""} ${e.message || e}`); }
    const bloco = (resp.content || []).find((c) => c.type === "tool_use"); let r = bloco?.input;
    if (!r) { const txt = (resp.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n"); const m = txt.match(/\{[\s\S]*\}/); try { r = m ? JSON.parse(m[0]) : null; } catch { r = null; } if (!r) throw new HttpsError("internal", "A IA não devolveu as declarações estruturadas."); }
    const uso = resp.usage || {};
    return { declaracoes: (r.declaracoes || []).map((d) => ({ titulo: String(d.titulo || "Declaração"), referencia: d.referencia || "", fase: d.fase || "outra", destinatario: d.destinatario || "", texto: String(d.texto || ""), pendencias: Array.isArray(d.pendencias) ? d.pendencias : [], quemAssina: d.quemAssina === "contador" ? "contador" : "representante", forma: d.forma === "sistema" ? "sistema" : "documento" })), observacoes: r.observacoes || "", meta: { modelo: resp.model, tokensEntrada: (uso.input_tokens || 0) + (uso.cache_read_input_tokens || 0) + (uso.cache_creation_input_tokens || 0), tokensSaida: uso.output_tokens || 0, segundos: Math.round((Date.now() - t0) / 1000), stopReason: resp.stop_reason, paginas: paginasEnviadas, paginasTotal } };
  } catch (e) { if (e instanceof HttpsError) throw e; console.error("extrairDeclaracoes:", e); throw new HttpsError("internal", `Erro no servidor: ${e.message || e}`); }
});

// Kit de habilitação (ZIP ou PDF único) — ver kit.js
const { gerarKit } = require("./kit.js");
exports.gerarKitDocumentos = onCall({ memory: "1GiB", timeoutSeconds: 300, cors: true, invoker: "public" }, (req) => gerarKit(req));

// Checklist de habilitação: relê os PDFs da análise (só páginas de habilitação/qualificação) e lista as exigências com referência.
exports.extrairHabilitacao = onCall({ secrets: [ANTHROPIC_API_KEY], memory: "1GiB", timeoutSeconds: 540, cors: true, invoker: "public" }, async (req) => {
  try {
    if (!req.auth) throw new HttpsError("unauthenticated", "Faça login para usar a IA.");
    const { arquivos, prompt, certame } = req.data || {}; const modelo = escolherModelo(req.data?.modelo);
    if (!Array.isArray(arquivos) || !arquivos.length) throw new HttpsError("invalid-argument", "A análise não tem os PDFs guardados; analise o edital novamente.");
    if (arquivos.length > 4) throw new HttpsError("invalid-argument", "No máximo 4 PDFs.");
    const bucket = admin.storage().bucket(); const lidos = [];
    for (let i = 0; i < arquivos.length; i++) {
      const a = arquivos[i]; if (typeof a.path !== "string" || !a.path.startsWith("anexos/editais/")) throw new HttpsError("invalid-argument", "Caminho de arquivo inválido.");
      let buf; try { [buf] = await bucket.file(a.path).download(); } catch (e) { throw new HttpsError("not-found", `Não encontrei ${a.nome || a.path} no Storage.`); }
      let lido = { paginas: [], semTexto: [], imagens: [] }, falhou = false; try { lido = await lerPdf(buf, { comImagens: false }); } catch (e) { falhou = true; }
      lidos.push({ i, nome: a.nome || a.path.split("/").pop(), buf, lido, imagem: falhou || (lido.paginas.length && lido.semTexto.length > lido.paginas.length * 0.5) });
    }
    // monta o conteúdo: só páginas de habilitação (padrão) ou todas (2ª tentativa, quando a 1ª não acha nada)
    const montar = (todas) => { const content = []; let paginasTotal = 0, paginasEnviadas = 0;
      for (const { i, nome, buf, lido, imagem } of lidos) {
        if (imagem) { content.push({ type: "text", text: `Documento ${i + 1}: ${nome} (lido por imagem)` }); content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") } }); paginasTotal += lido.paginas.length || 1; paginasEnviadas += lido.paginas.length || 1; continue; }
        const sel = todas ? lido.paginas.map((_, k) => k) : paginasHabilitacao(lido.paginas); paginasTotal += lido.paginas.length; paginasEnviadas += sel.length;
        content.push({ type: "text", text: sel.map((k) => `--- Documento ${i + 1}: ${nome} — página ${k + 1} ---\n${lido.paginas[k] || "[página sem texto]"}`).join("\n\n") });
      }
      content.push({ type: "text", text: `${todas ? "Acima está o edital completo" : "Os trechos acima são as páginas que tratam de habilitação/qualificação"} (${paginasEnviadas} de ${paginasTotal} páginas; o número da página está no marcador). Liste TODAS as exigências de habilitação (jurídica, fiscal/trabalhista, técnica, econômico-financeira) e as providências, com referência e condições, chamando a ferramenta registrar_habilitacao. Se realmente não houver seção de habilitação nos trechos, devolva exigencias vazio e explique em observacoes onde ela deve estar.` });
      return { content, paginasTotal, paginasEnviadas }; };
    const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY.value(), maxRetries: 1, timeout: 420000 }); const t0 = Date.now();
    const chamar = async (todas) => { const { content, paginasTotal, paginasEnviadas } = montar(todas);
      console.log("extrairHabilitacao: paginas", paginasEnviadas, "de", paginasTotal, todas ? "(todas)" : "(filtro)");
      let resp;
      try { resp = await client.messages.stream({ model: modelo, max_tokens: 12000, system: systemPromptHabilitacao(prompt, certame), tools: [TOOL_HAB], tool_choice: { type: "tool", name: "registrar_habilitacao" }, messages: [{ role: "user", content }] }).finalMessage(); }
      catch (e) { console.error("Anthropic:", e); throw new HttpsError("internal", `Falha na IA: ${e.status || ""} ${e.message || e}`); }
      const bloco = (resp.content || []).find((c) => c.type === "tool_use"); let r = bloco?.input;
      if (!r) { const txt = (resp.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n"); const m = txt.match(/\{[\s\S]*\}/); try { r = m ? JSON.parse(m[0]) : null; } catch { r = null; } }
      console.log("extrairHabilitacao: stop", resp.stop_reason, "exigencias", (r?.exigencias || []).length, "out", resp.usage?.output_tokens, "obs", String(r?.observacoes || "").slice(0, 200));
      return { r, resp, paginasTotal, paginasEnviadas }; };
    let { r, resp, paginasTotal, paginasEnviadas } = await chamar(false);
    // nada encontrado com o filtro de páginas e o edital não foi todo enviado → tenta com o edital inteiro (limite de 200 páginas)
    if ((!r || !(r.exigencias || []).length) && paginasEnviadas < paginasTotal && paginasTotal <= 200) { const seg = await chamar(true); if (seg.r && (seg.r.exigencias || []).length) ({ r, resp, paginasTotal, paginasEnviadas } = seg); else if (!r) r = seg.r; }
    if (!r) throw new HttpsError("internal", "A IA não devolveu o checklist em formato utilizável.");
    const uso = resp.usage || {};
    return { exigencias: (r.exigencias || []).map((x) => ({ tipo: x.tipo || "providencia", nome: String(x.nome || "Exigência"), descricao: String(x.descricao || ""), referencia: x.referencia || "", prazoEmissaoDias: Number.isFinite(+x.prazoEmissaoDias) && +x.prazoEmissaoDias > 0 ? +x.prazoEmissaoDias : null, condicao: x.condicao || "", natureza: x.natureza === "providencia" ? "providencia" : "documento", modelo: x.modelo || "outro", quando: x.quando || "" })), observacoes: r.observacoes || "",
      meta: { modelo, paginasEnviadas, paginasTotal, ms: Date.now() - t0, inputTokens: uso.input_tokens, outputTokens: uso.output_tokens, stopReason: resp.stop_reason } };
  } catch (e) { if (e instanceof HttpsError) throw e; console.error("extrairHabilitacao:", e); throw new HttpsError("internal", `Erro no servidor: ${e.message || e}`); }
});

// Auditoria do concorrente: lê os PDFs do concorrente (proposta, habilitação) + trechos do edital e devolve atendimento ponto a ponto, intenção e razões de recurso.
const RE_PROPOSTA = /proposta|validade\s+da\s+proposta|prazo\s+de\s+entrega|garantia|marca|modelo|cat[áa]logo|julgamento|desclassifica/i;
function paginasRecurso(paginas) {
  const sel = new Set([0, 1].filter((k) => k < paginas.length));
  paginas.forEach((t, k) => { const txt = t || ""; if (RE_SECAO.test(txt) || (txt.match(new RegExp(RE_HAB.source, "gi")) || []).length >= 3 || (txt.match(new RegExp(RE_PROPOSTA.source, "gi")) || []).length >= 4) sel.add(k); });
  return [...sel].sort((a, b) => a - b).slice(0, 70);
}
exports.auditarConcorrente = onCall({ secrets: [ANTHROPIC_API_KEY], memory: "2GiB", timeoutSeconds: 540, cors: true, invoker: "public" }, async (req) => {
  try {
    if (!req.auth) throw new HttpsError("unauthenticated", "Faça login para usar a IA.");
    const { arquivosEdital = [], arquivosConcorrente = [], contexto = {}, prompt } = req.data || {}; const modelo = escolherModelo(req.data?.modelo);
    if (!Array.isArray(arquivosConcorrente) || !arquivosConcorrente.length) throw new HttpsError("invalid-argument", "Anexe ao menos um documento do concorrente.");
    if (arquivosConcorrente.length > 6 || arquivosEdital.length > 4) throw new HttpsError("invalid-argument", "No máximo 6 PDFs do concorrente e 4 do edital.");
    const bucket = admin.storage().bucket(); const content = []; let pagsEdital = 0, pagsConc = 0;
    const ler = async (a, prefixo) => { if (typeof a.path !== "string" || !a.path.startsWith(prefixo)) throw new HttpsError("invalid-argument", "Caminho de arquivo inválido.");
      let buf; try { [buf] = await bucket.file(a.path).download(); } catch (e) { throw new HttpsError("not-found", `Não encontrei ${a.nome || a.path} no Storage.`); }
      let lido = { paginas: [], semTexto: [], imagens: [] }, falhou = false; try { lido = await lerPdf(buf, { comImagens: false }); } catch (e) { falhou = true; }
      return { buf, lido, nome: a.nome || a.path.split("/").pop(), imagem: falhou || (lido.paginas.length && lido.semTexto.length > lido.paginas.length * 0.5) }; };
    // edital: só trechos relevantes
    for (let i = 0; i < arquivosEdital.length; i++) { const { buf, lido, nome, imagem } = await ler(arquivosEdital[i], "anexos/editais/");
      if (imagem) { content.push({ type: "text", text: `EDITAL ${i + 1}: ${nome} (lido por imagem)` }); content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") } }); pagsEdital += lido.paginas.length || 1; continue; }
      const sel = paginasRecurso(lido.paginas); pagsEdital += sel.length;
      content.push({ type: "text", text: `=== EDITAL ${i + 1}: ${nome} — trechos (${sel.length} de ${lido.paginas.length} páginas) ===\n` + sel.map((k) => `--- Edital — página ${k + 1} ---\n${lido.paginas[k] || "[página sem texto]"}`).join("\n\n") }); }
    // concorrente: documentos inteiros (limite de 150 páginas no total)
    let restante = 150;
    for (let i = 0; i < arquivosConcorrente.length; i++) { const { buf, lido, nome, imagem } = await ler(arquivosConcorrente[i], "anexos/concorrentes/");
      if (imagem) { content.push({ type: "text", text: `DOCUMENTO DO CONCORRENTE ${i + 1}: ${nome} (lido por imagem)` }); content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") } }); pagsConc += lido.paginas.length || 1; continue; }
      const n = Math.min(lido.paginas.length, restante); restante -= n; pagsConc += n;
      content.push({ type: "text", text: `=== DOCUMENTO DO CONCORRENTE ${i + 1}: ${nome} (${lido.paginas.length} páginas${n < lido.paginas.length ? `; enviadas as ${n} primeiras` : ""}) ===\n` + lido.paginas.slice(0, n).map((t, k) => `--- ${nome} — página ${k + 1} ---\n${t || "[página sem texto]"}`).join("\n\n") }); }
    content.push({ type: "text", text: `Audite os documentos do concorrente contra o edital (trechos acima, especificações dos itens e checklist no sistema). Cite sempre cláusula/página do edital e documento/página do concorrente. Chame a ferramenta registrar_auditoria.` });
    const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY.value(), maxRetries: 1, timeout: 480000 }); const t0 = Date.now();
    console.log("auditarConcorrente: paginas edital", pagsEdital, "concorrente", pagsConc, "papel", contexto.papel);
    let resp;
    try { resp = await client.messages.stream({ model: modelo, max_tokens: 16000, system: systemPromptRecurso(prompt, contexto), tools: [TOOL_REC], tool_choice: { type: "tool", name: "registrar_auditoria" }, messages: [{ role: "user", content }] }).finalMessage(); }
    catch (e) { console.error("Anthropic:", e); throw new HttpsError("internal", `Falha na IA: ${e.status || ""} ${e.message || e}`); }
    const bloco = (resp.content || []).find((c) => c.type === "tool_use"); const r = bloco?.input;
    if (!r) throw new HttpsError("internal", "A IA não devolveu a auditoria em formato utilizável.");
    console.log("auditarConcorrente: stop", resp.stop_reason, "pontos", (r.pontos || []).length, "out", resp.usage?.output_tokens);
    const uso = resp.usage || {};
    return { pontos: (r.pontos || []).map((x) => ({ area: x.area || "proposta", exigencia: String(x.exigencia || ""), referenciaEdital: x.referenciaEdital || "", evidencia: x.evidencia || "", resultado: ["atendeu", "nao_atendeu", "duvida"].includes(x.resultado) ? x.resultado : "duvida", solidez: ["insanavel", "formal", "duvida", "ok"].includes(x.solidez) ? x.solidez : "duvida", fundamento: x.fundamento || "", item: x.item || "" })),
      resumo: r.resumo || "", recomendacao: r.recomendacao || "", intencao: r.intencao || "", razoes: r.razoes || "", documentosFaltantes: Array.isArray(r.documentosFaltantes) ? r.documentosFaltantes : [],
      meta: { modelo, pagsEdital, pagsConc, ms: Date.now() - t0, inputTokens: uso.input_tokens, outputTokens: uso.output_tokens, stopReason: resp.stop_reason } };
  } catch (e) { if (e instanceof HttpsError) throw e; console.error("auditarConcorrente:", e); throw new HttpsError("internal", `Erro no servidor: ${e.message || e}`); }
});
