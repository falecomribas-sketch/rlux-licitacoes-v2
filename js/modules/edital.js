// Analisar edital (IA) — Etapa A: leitura do edital e dos anexos, sem gravar nada no banco.
// Aba Resumo: 7 campos (órgão, nº, município/UF, validade, amostra, entrega, garantia) com base, documentação especial, observações.
// Aba Itens: itens do portfólio encontrados, com página. A proposta (Etapa D) virá depois.
import { analisarEdital, casarItens, extrairDeclaracoes, extrairHabilitacao, enviarDocsConcorrente, auditarConcorrente } from "../core/ia.js?v=20261208-190842";
import { gerarPdfDeclaracoes, nomeArquivoDecl } from "../pdf/declaracoes.js?v=20261208-190842";
import { iniciarBalanco, dadosBalancoIA, temBalanco } from "../core/balanco.js?v=20261208-190842";
import { docsParaData, cruzarHabilitacao, resumoHabilitacao, categoriaDoTipo, catNome } from "../core/documentos.js?v=20261208-190842";
import { abrirFormDocumento } from "./documentos.js?v=20261208-190842";
import { EMPRESA } from "../core/pdf.js?v=20261208-190842";
import { candidatosPara, nomeFamilia, historicoProduto } from "../core/casar.js?v=20261208-190842";
import { iniciarPreco, piso, pedidoMinimoSemAjuste, custoVencido, getCfg, notaEncargo } from "../core/preco.js?v=20261208-190842";
import { lanceDesempate } from "../core/resultados.js?v=20261208-190842";
import { getRegras, iniciarRegras, getPrompts, iniciarPrompts } from "./parametros.js?v=20261208-190842";
import { store } from "../core/store.js?v=20261208-190842";
import { ssel } from "../core/ssel.js?v=20261208-190842";
import { podeEditar, currentUser } from "../core/auth.js?v=20261208-190842";
import { formModal, lerForm, campo, inputTxt, inputNum, inputData, select, linha, exportarExcel, exportarExcelFormatado, abrirExcel, salvarWorkbook, XL, UFS } from "../core/forms.js?v=20261208-190842";
import { newId } from "../core/store.js?v=20261208-190842";
import { navigate } from "../core/router.js?v=20261208-190842";
import { opcoesOrgaos, TIPOS } from "./licitacoes.js?v=20261208-190842";
import { toTitleCase, dataLocal, hojeIso, fmtDc } from "../core/utils.js?v=20261208-190842";
import { toast, icon, tag, vazio, closeModal, confirmar } from "../core/ui.js?v=20261208-190842";
import { esc, fmt, fmtNum, fmtD, cnpjDigitos, cnpjFormatado } from "../core/utils.js?v=20261208-190842";
import { faixaOrgao, relacaoDe } from "../core/orgao-relacao.js?v=20261208-190842";
import { copiarTexto } from "../core/regua.js?v=20261208-190842";

let ultima = null, arquivos = [], ocupado = false, aba = "edital", modelo = "claude-haiku-5-5";
const MODELOS = [["claude-haiku-5-5", "Haiku — econômico (padrão)"], ["claude-sonnet-5-5", "Sonnet — mais preciso (~3× o custo)"]];
const NAO_LOC = /não localizado/i;

export default {
  id: "edital", titulo: "Analisar edital (IA)", grupo: "Licitações", icone: "bulb",
  render(el) {
    histBusca = ""; histSit = ""; histOrd = "analise"; histDir = "desc"; histDe = ""; histAte = ""; histPortal = "";
    iniciarPreco(); iniciarRegras(); iniciarPrompts(); iniciarBalanco();
    el.innerHTML = `
      <div class="page-head"><h2>Analisar edital (IA)</h2><div class="actions" id="acoes"></div></div>
      <div class="card" id="entrada"><div class="card-body">
        <p class="muted" style="margin:0 0 10px;font-size:13px">Envie o edital e, se houver, o termo de referência e anexos (até 4 PDFs, 30 MB cada). A IA lê tudo no servidor e devolve as respostas com a cláusula/página. Nada é gravado: use para decidir se vale participar e quais itens cotar.</p>
        <label class="dropzone" id="dz" style="display:block">${icon("upload")} <span id="dz-txt">Clique para escolher os PDFs ou arraste aqui</span><input type="file" accept="application/pdf,.pdf" multiple hidden></label>
        <div id="lista" style="margin-top:10px"></div>
        <div style="display:flex;gap:10px;align-items:center;margin-top:12px;flex-wrap:wrap"><button class="btn btn-primary" id="btn-analisar" disabled>${icon("bulb")} Analisar edital</button><label class="field field-inline"><span>Modelo</span><select id="sel-modelo">${MODELOS.map(([v, t]) => `<option value="${v}" ${modelo === v ? "selected" : ""}>${t}</option>`).join("")}</select></label><span class="muted" id="progresso" style="font-size:13px"></span></div><div id="andamento" class="andamento" hidden></div>
      </div></div>
      <div id="resultado" style="margin-top:16px"></div>
      <div class="card" id="historico" style="margin-top:16px"></div>`;
    const inp = el.querySelector("input[type=file]"), dz = el.querySelector("#dz"), btn = el.querySelector("#btn-analisar"), prog = el.querySelector("#progresso");
    const lista = () => { el.querySelector("#lista").innerHTML = arquivos.length ? `<div class="list">${arquivos.map((f, i) => `<div class="list-item"><div class="list-main"><div class="list-title">${esc(f.name)}</div><div class="list-sub">${(f.size / 1024 / 1024).toFixed(1)} MB</div></div><button class="icon-btn sm danger" data-rm="${i}" title="Remover">${icon("x")}</button></div>`).join("")}</div>` : ""; btn.disabled = !arquivos.length || ocupado; };
    const add = (files) => { for (const f of files) { if (arquivos.length >= 4) { toast("No máximo 4 PDFs.", "erro"); break; } if (!/\.pdf$/i.test(f.name)) { toast(`${f.name} não é PDF.`, "erro"); continue; } arquivos.push(f); if (/\bETP\b|estudo\s*t[ée]cnico/i.test(f.name)) toast("ETP (estudo técnico preliminar) raramente acrescenta algo ao Edital + TR e encarece a leitura. Inclua só se a planilha de itens estiver nele.", "aviso", 9000); } lista(); };
    inp.addEventListener("change", () => { add(inp.files); inp.value = ""; });
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("over"); }); dz.addEventListener("dragleave", () => dz.classList.remove("over"));
    dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("over"); add(e.dataTransfer.files); });
    el.querySelector("#lista").addEventListener("click", (e) => { const b = e.target.closest("[data-rm]"); if (b) { arquivos.splice(+b.dataset.rm, 1); lista(); } });
    el.querySelector("#sel-modelo").addEventListener("change", (e) => { modelo = e.target.value; });
    btn.addEventListener("click", async () => {
      ocupado = true; lista(); prog.textContent = "";
      const and_ = iniciarAndamento(el.querySelector("#andamento"), btn);
      and_.etapa("Preparando os arquivos…");
      // mesmo conjunto de PDFs já analisado? evita pagar duas vezes
      let hash = ""; try { hash = await hashArquivos(arquivos); } catch { hash = ""; }
      const igual = hash ? store.get("analises").find((a) => a.hashArquivos === hash) : null;
      if (igual) {
        const abrir = await confirmar(`Estes mesmos PDFs já foram analisados em ${fmtD(dataLocal(igual.criadoEm))} (${modalidadeCurta(igual.resumo?.modalidade)} ${numeroCurto(igual.resumo?.numero) || ""}). Abrir a análise existente em vez de pagar uma nova?`, { ok: "Abrir a existente", cancelar: "Analisar de novo" });
        if (abrir) { and_.fim(); ultima = JSON.parse(JSON.stringify(igual)); aba = "edital"; arquivos = []; ocupado = false; lista(); mostrar(el); return; }
      }
      try { ultima = await analisarEdital(arquivos, { modelo, prompt: getPrompts().analise, onProgresso: (t) => and_.etapa(t) }); separarNumeroPortal(ultima); and_.etapa("Guardando a análise…"); ultima.hashArquivos = hash; registrarUso(ultima, "analise", ultima.meta); ultima.arquivosNomes = arquivos.map((f) => f.name); ultima.criadoEm = new Date().toISOString(); ultima.usuario = currentUser?.email || ""; await salvarAnalise(); toast("Análise concluída."); }
      catch (e) { toast(e.message, "erro", 8000); }
      and_.fim();
      ocupado = false; lista(); mostrar(el);
    });
    const agir = (act, id) => {
      if (act === "aba") { aba = id; mostrar(el); }
      if (act === "excel") exportarExcel((ultima.itens || []).map((i) => ({ Item: i.item, Lote: i.lote || "", "Descrição EDITAL": i.descricao, Unidade: i.unidade || "", Quantidade: i.quantidade ?? "", "Preço de Referência": i.precoReferencia ?? "", "ME/EPP": i.exclusivoMeEpp || "", "Marca ref.": i.marcaReferencia || "", Família: i.familia || "", Página: i.pagina ?? "" })), "Itens", "itens_edital");
      if (act === "copiar") copiarTexto(textoResumo(ultima)).then(() => toast("Resumo copiado."));
      if (act === "nova") { ultima = null; arquivos = []; lista(); mostrar(el); }
      if (act === "voltar") { ultima = null; mostrar(el); historico(el); el.querySelector("#historico")?.scrollIntoView({ behavior: "smooth", block: "start" }); }
      if (act === "casar") casar(el);
      if (act === "nova-licitacao") novaLicitacao(el);
      if (act === "disputa") { const inp = el.querySelector("#disputa-file"); if (inp) { inp.onchange = () => { if (inp.files[0]) preencherDisputa(inp.files[0]); inp.value = ""; }; inp.click(); } }
      if (act === "effecti") { const inp = el.querySelector("#effecti-file"); if (inp) { inp.onchange = () => { if (inp.files[0]) preencherEffecti(inp.files[0]); inp.value = ""; }; inp.click(); } }
      if (act === "excel-corr") { const ls = linhasCorr(); const CONF = { alta: "ALTA", media: "MÉDIA", baixa: "BAIXA", nenhuma: "—" };
        exportarExcelFormatado([
          { nome: "ITENS_ENCONTRADOS", colunas: [{ chave: "item", titulo: "ITEM", largura: 7 }, { chave: "desc", titulo: "Descrição EDITAL", largura: 60 }, { chave: "qtd", titulo: "Quantidade", largura: 12 }, { chave: "ref", titulo: "Preço de Referência", largura: 18, moeda: true }, { chave: "nosso", titulo: "Nosso Item", largura: 45 }, { chave: "junto", titulo: "JUNTO", largura: 26 }, { chave: "custo", titulo: "Custo", largura: 12, moeda: true }, { chave: "piso", titulo: "Piso de venda", largura: 14, moeda: true }, { chave: "conf", titulo: "CONFIANÇA", largura: 12 }, { chave: "just", titulo: "JUSTIFICATIVA", largura: 60 }, { chave: "obs", titulo: "Observação", largura: 40 }],
            rows: ls.filter((x) => x.p).map((x) => ({ item: x.it.item, desc: x.it.descricao, qtd: `${x.it.quantidade ?? ""} ${x.it.unidade || ""}`.trim(), ref: x.it.precoReferencia ?? "", nosso: x.p.nome, junto: `${x.p.marca || ""} / ${x.p.codigo}`, custo: x.p.custo ?? "", piso: +pisoUF(x.p.custo).toFixed(2), conf: CONF[x.c?.confianca] || "", just: x.c?.justificativa || "", obs: x.c?.observacao || "" })) },
          { nome: "ITENS_NAO_LOCALIZADOS", colunas: [{ chave: "item", titulo: "ITEM", largura: 7 }, { chave: "desc", titulo: "Descrição EDITAL", largura: 60 }, { chave: "qtd", titulo: "Quantidade", largura: 12 }, { chave: "motivo", titulo: "MOTIVO", largura: 50 }],
            rows: ls.filter((x) => !x.p).map((x) => ({ item: x.it.item, desc: x.it.descricao, qtd: `${x.it.quantidade ?? ""} ${x.it.unidade || ""}`.trim(), motivo: x.c?.justificativa || "Sem candidato na família" })) },
        ], "RESULTADO_CRUZAMENTO_RLUX"); }
    };
    el.addEventListener("click", (e) => { const b = e.target.closest("#resultado [data-act], #acoes [data-act]"); if (b) agir(b.dataset.act, b.dataset.id); });
    el.querySelector("#historico").addEventListener("click", async (e) => {
      const x = e.target.closest("[data-excluir]");
      if (x) { const a = store.find("analises", x.dataset.excluir); if (!a) return; if (!await confirmar(`Excluir a análise de ${modalidadeCurta(a.resumo?.modalidade)} ${numeroCurto(a.resumo?.numero) || ""}?${a.criada ? " A licitação e a proposta criadas a partir dela continuam existindo." : ""}`, { ok: "Excluir", perigo: true })) return; await store.remove("analises", a.id); if (ultima?.id === a.id) { ultima = null; mostrar(el); } toast("Análise excluída."); return; }
      const b = e.target.closest("[data-abrir]"); if (!b) return; const a = store.find("analises", b.dataset.abrir); if (!a) return; ultima = JSON.parse(JSON.stringify(a)); aba = "edital"; mostrar(el); window.scrollTo({ top: 0, behavior: "smooth" }); });
    const hist = () => historico(el); hist(); const uA = store.on("analises", hist), uP = store.on("propostas", () => { hist(); if (ultima) mostrar(el); }); unsubH = () => { uA(); uP(); };
    lista(); mostrar(el);
  },
  destroy() { unsubH?.(); unsubH = null; },
};

// Tira modalidade repetida e o processo do número ("Pregão Eletrônico nº 009/2026 (Processo nº 15…)" → "009/2026")
const numeroCurto = (n) => { let t = String(n || "").replace(/\(.*?\)/g, "").replace(/[-–—]\s*processo.*$/i, ""); t = t.replace(/^(preg[ãa]o\s*(eletr[ôo]nico|presencial)?|dispensa\s*(eletr[ôo]nica)?|concorr[êe]ncia|credenciamento|tomada de pre[çc]os)\s*/i, "").replace(/^n[º°.]?\s*/i, "").trim(); return t; };
const modalidadeCurta = (m) => { const t = String(m || ""); if (/preg[ãa]o/i.test(t)) return "Pregão Eletrônico"; if (/dispensa/i.test(t)) return "Dispensa Eletrônica"; if (/concorr/i.test(t)) return "Concorrência"; if (/credenc/i.test(t)) return "Credenciamento"; return t.split(/[(,–-]/)[0].trim() || "Licitação"; };
const sim = (t) => /^\s*sim/i.test(t || "") && !NAO_LOC.test(t || "");
function semaforo(r) {
  const R = r.resumo || {}; const vermelho = [], amarelo = [];
  if (sim(R.exigeAmostra)) vermelho.push("Exige amostra");
  if (!(r.itens || []).length) vermelho.push("Nenhum item do portfólio");
  if (R.multiplosEnderecos) amarelo.push("Múltiplos endereços de entrega");
  if (sim(R.garantiaContratual)) amarelo.push("Garantia contratual");
  (r.documentacaoEspecial || []).forEach((d) => amarelo.push(d.documento));
  if (r.habilitacao?.length) { const rh = resumoHabilitacao(cruzarHabilitacao(r.habilitacao, store.get("documentos"), isoOk(R.dataSessao) ? R.dataSessao.slice(0, 10) : "")); if (rh.texto) (rh.grave ? vermelho : amarelo).unshift(rh.texto); }
  if (vermelho.length) return { cor: "tag-red", txt: "Atenção antes de participar", lista: vermelho.concat(amarelo) };
  if (amarelo.length) return { cor: "tag-amber", txt: "Participar com cuidado", lista: amarelo };
  return { cor: "tag-green", txt: "Sem exigências incomuns", lista: [] };
}

function mostrar(el) {
  if (ultima) separarNumeroPortal(ultima);
  const box = el.querySelector("#resultado"), acoes = el.querySelector("#acoes"); if (!box) return;
  if (!ultima) { box.innerHTML = ""; acoes.innerHTML = ""; return; }
  const r = ultima, L = r.resumo || {}, s = semaforo(r), m = r.meta || {};
  acoes.innerHTML = `<button class="btn btn-ghost" data-act="voltar" title="Fechar esta análise e voltar à lista">← Voltar</button><button class="btn btn-ghost" data-act="copiar">${icon("file")} Copiar resumo</button><button class="btn btn-ghost" data-act="excel">${icon("download")} Excel dos itens</button><button class="btn btn-ghost" data-act="nova">${icon("plus")} Nova análise</button>${r.correspondencia && podeEditar() && !criadaValida(r) ? `<button class="btn btn-primary" data-act="nova-licitacao">${icon("plus")} ${r.criada ? "Gerar proposta novamente" : "Nova licitação"}</button>` : ""}${criadaValida(r) ? `<a class="btn btn-primary" href="#propostas">${icon("doc")} Ver proposta #${propostaCriada(r).num}</a>` : ""}`;
  const semTexto = (r.documentos || []).filter((d) => d.semTexto > 0);
  box.innerHTML = `
    <div class="card" style="margin-bottom:16px"><div class="card-body" style="display:flex;flex-wrap:wrap;gap:16px;align-items:center">
      <div style="flex:1;min-width:260px"><div style="font-size:16px;font-weight:600">${esc(modalidadeCurta(L.modalidade))}${numeroCurto(L.numero) ? " nº " + esc(numeroCurto(L.numero)) : ""}</div><div class="muted">${esc(L.orgao || "")}${L.uasg && !NAO_LOC.test(L.uasg) ? " · UASG " + esc(L.uasg) : ""}${L.municipio ? " · " + esc(L.municipio) + (L.estado ? "/" + esc(L.estado) : "") : L.estado ? " · " + esc(L.estado) : ""}${L.dataSessao ? " · sessão " + fmtD(L.dataSessao) + (L.horaSessao ? " " + esc(L.horaSessao) : "") : ""}</div></div>
      <div style="text-align:right;max-width:420px">${tag(s.txt, s.cor)}${s.lista.length ? `<ul class="muted" style="font-size:12px;margin:6px 0 0;padding-left:18px;text-align:left">${s.lista.slice(0, 4).map((x) => `<li>${esc(x.length > 90 ? x.slice(0, 87) + "…" : x)}</li>`).join("")}${s.lista.length > 4 ? `<li>+ ${s.lista.length - 4} — veja o alerta completo abaixo</li>` : ""}</ul>` : ""}</div>
    </div>
    ${semTexto.length ? `<div class="card-body" style="padding-top:0"><div class="info-box" style="border-color:var(--amber)"><div><div class="k">PDF lido por imagem — confira as referências</div>${semTexto.map((d) => `${esc(d.nome)}: ${d.semTexto} de ${d.paginas} páginas sem texto`).join(" · ")}</div></div></div>` : ""}</div>
    <div class="tabs"><button class="tab ${aba === "edital" ? "active" : ""}" data-act="aba" data-id="edital">Resumo do edital</button><button class="tab ${aba === "itens" ? "active" : ""}" data-act="aba" data-id="itens">Itens do portfólio (${(r.itens || []).length})</button><button class="tab ${aba === "corr" ? "active" : ""}" data-act="aba" data-id="corr">Correspondência${r.correspondencia ? ` (${r.correspondencia.filter((c) => c.produtoId).length}/${(r.itens || []).length})` : ""}</button><button class="tab ${aba === "decl" ? "active" : ""}" data-act="aba" data-id="decl">Declarações${r.declaracoes ? ` (${r.declaracoes.length})` : ""}</button><button class="tab ${aba === "hab" ? "active" : ""}" data-act="aba" data-id="hab">Habilitação${r.habilitacao ? ` (${r.habilitacao.length})` : ""}</button><button class="tab ${aba === "rec" ? "active" : ""}" data-act="aba" data-id="rec">Recurso${r.recurso?.pontos ? ` (${r.recurso.pontos.filter((p) => p.resultado === "nao_atendeu").length})` : ""}</button></div>
    ${aba === "edital" ? abaEdital(r, L) : aba === "itens" ? abaItens(r) : aba === "decl" ? abaDecl(r) : aba === "hab" ? abaHab(r) : aba === "rec" ? abaRec(r) : abaCorr(r, el)}
    <p class="muted" style="font-size:11.5px;margin-top:12px">${esc(m.modelo || "")} · ${m.paginas || 0} página(s) · ${fmtNum((m.tokensEntrada || 0) + (m.tokensCache || 0))} tokens lidos · ${fmtNum(m.tokensSaida)} gerados${(r.documentos || []).some((d) => d.modo === "pdf") ? " · <strong>modo PDF (escaneado)</strong>" : ""} · ${m.segundos || 0}s${m.stopReason === "max_tokens" ? (m.complementoResumo ? " · <strong style=\"color:var(--amber-txt)\">lista de itens pode estar incompleta (limite de resposta); resumo obtido em 2ª chamada</strong>" : " · <strong style=\"color:var(--red)\">resposta truncada — edital muito extenso, divida os PDFs</strong>") : ""} · arquivos: ${esc((r.arquivosNomes || []).join(", "))}</p>`;
  if (aba === "corr") ligarCorr(el);
  if (aba === "decl") ligarDecl(el);
  if (aba === "hab") ligarHab(el);
  if (aba === "rec") ligarRec(el);
}

// ---------- Etapa C: correspondência ----------
let casando = false, unsubH = null;
// SHA-256 do conjunto de PDFs (independe da ordem)
async function hashArquivos(files) {
  const partes = []; for (const f of files) { const h = await crypto.subtle.digest("SHA-256", await f.arrayBuffer()); partes.push([...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("")); }
  return partes.sort().join("|").slice(0, 200);
}
// Histórico de consumo de IA desta análise (para o painel de custo em Parâmetros)
function registrarUso(r, etapa, meta) {
  if (!r || !meta) return; (r.usoIA ||= []).push({ etapa, modelo: meta.modelo || "", entrada: (meta.tokensEntrada || 0) + (meta.tokensCache || 0), saida: meta.tokensSaida || 0, em: new Date().toISOString(), usuario: currentUser?.email || "" });
}
async function salvarAnalise(alvo = ultima) {
  if (!alvo) return; if (!alvo.id) alvo.id = newId();
  const { arquivosNomes, ...dados } = alvo; // tudo é serializável (sem File)
  try { await store.setItem("analises", { ...dados, arquivosNomes: arquivosNomes || [], atualizadoEm: new Date().toISOString() }); } catch (e) { console.error(e); toast("Não consegui gravar a análise (ela continua na tela).", "erro"); }
}
// piso pela UF do órgão da análise aberta (encargo estadual, ex.: TO 13%)
const ufUltima = () => ultima?.resumo?.estado || "";
const pisoUF = (custo) => piso(custo, getCfg(), ufUltima());
let histBusca = "", histSit = "", histOrd = "analise", histDir = "desc", histDe = "", histAte = "", histPortal = ""; // ordenação: analise | disputa | orgao | itens | corr | situacao
const SIT_HIST = [["", "Todas"], ["proposta", "Com proposta"], ["analisado", "Só analisadas"], ["semcorr", "Sem correspondência"], ["minhas", "Minhas"]];
function historico(el) {
  const box = el.querySelector("#historico"); if (!box) return;
  const todas = store.get("analises").slice().sort((a, b) => (b.criadoEm || "").localeCompare(a.criadoEm || ""));
  const q = normTxt(histBusca); const eu = (currentUser?.email || "").toLowerCase();
  const lst = todas.filter((a) => { const L = a.resumo || {}; const n = (a.itens || []).length;
    if (histPortal) { const pid = portalIdDe(L); if (histPortal === "__sem" ? pid : pid !== histPortal) return false; }
    const ds = isoOk(L.dataSessao) ? L.dataSessao : ""; if (histDe && (!ds || ds < histDe)) return false; if (histAte && (!ds || ds > histAte)) return false;
    if (histSit === "proposta" && !criadaValida(a)) return false; if (histSit === "analisado" && criadaValida(a)) return false; if (histSit === "semcorr" && (a.correspondencia || n === 0)) return false; if (histSit === "minhas" && (a.usuario || "").toLowerCase() !== eu) return false;
    if (!q) return true; const alvo = normTxt([L.orgao, L.numero, L.modalidade, L.municipio, L.estado, L.uasg, a.usuario, portalDe(L), fmtD(dataLocal(a.criadoEm)), isoOk(L.dataSessao) ? fmtD(L.dataSessao) : String(L.dataSessao || ""), ...(a.itens || []).map((i) => i.descricao)].join(" ")); return q.split(/\s+/).every((t) => alvo.includes(t)); });
  const chave = { analise: (a) => a.criadoEm || "", disputa: (a) => (isoOk(a.resumo?.dataSessao) ? a.resumo.dataSessao : "9999-99-99") + " " + (a.resumo?.horaSessao || ""), orgao: (a) => normTxt(a.resumo?.orgao), portal: (a) => normTxt(portalDe(a.resumo)) || "zzz", itens: (a) => (a.itens || []).length, corr: (a) => (a.correspondencia || []).filter((x) => x.produtoId).length / Math.max(1, (a.itens || []).length), situacao: (a) => a.criada ? 2 : (a.itens || []).length ? 1 : 0 }[histOrd] || ((a) => a.criadoEm || "");
  lst.sort((a, b) => { const x = chave(a), y = chave(b); const c = typeof x === "number" ? x - y : String(x).localeCompare(String(y)); return histDir === "asc" ? c : -c; });
  const mostrarLst = lst.slice(0, 60);
  const th = (k, t, cls = "") => `<th class="${cls}"><a href="#" data-hist-ord="${k}" style="text-decoration:none;${histOrd === k ? "font-weight:700;color:var(--navy-2)" : "font-weight:600;color:inherit"}">${t}${histOrd === k ? (histDir === "asc" ? " ↑" : " ↓") : ""}</a></th>`;
  const disputa = (L) => { if (!L.dataSessao) return `<span class="muted">—</span>`;
    if (!isoOk(L.dataSessao)) return `<span class="muted" title="${esc(String(L.dataSessao))}">—</span><div class="muted" style="font-size:11px;max-width:120px;overflow:hidden;text-overflow:ellipsis" title="${esc(String(L.dataSessao))}">${esc(String(L.dataSessao))}</div>`;
    const hoje = hojeIso(); const dias = Math.round((new Date(L.dataSessao + "T00:00:00") - new Date(hoje + "T00:00:00")) / 864e5);
    const cor = dias < 0 ? "color:var(--muted)" : dias === 0 ? "color:var(--red);font-weight:700" : dias <= 3 ? "color:var(--amber-txt);font-weight:600" : ""; const rot = dias < 0 ? "realizada" : dias === 0 ? "hoje" : dias === 1 ? "amanhã" : `em ${dias} dias`;
    return `<div style="${cor}">${fmtDc(L.dataSessao)}${L.horaSessao ? ` <span style="font-weight:400">${esc(String(L.horaSessao).slice(0, 5))}</span>` : ""}</div><div class="muted" style="font-size:11px">${rot}</div>`; };
  box.innerHTML = `<div class="card-head"><h2>Análises recentes</h2><span class="muted" style="font-size:12px">${mostrarLst.length} de ${todas.length}</span></div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 16px;border-bottom:1px solid var(--border)">
      <label class="search" style="min-width:260px"><span class="search-ic">${icon("search")}</span><input type="search" id="hist-busca" class="input" placeholder="Buscar por órgão, número, cidade, item, usuário…" value="${esc(histBusca)}"></label>
      <div style="display:flex;gap:6px;flex-wrap:wrap">${SIT_HIST.map(([k, t]) => `<button class="chip ${histSit === k ? "active" : ""}" data-hist-sit="${k}">${t}</button>`).join("")}</div>
      <div style="display:flex;gap:6px;align-items:center;font-size:12.5px;color:var(--text-2)"><span>Disputa de</span><input type="date" id="hist-de" class="input input-sm" value="${histDe}" style="width:140px"><span>até</span><input type="date" id="hist-ate" class="input input-sm" value="${histAte}" style="width:140px"><span style="margin-left:8px">Portal</span><select id="hist-portal" class="input input-sm" style="width:auto;max-width:170px"><option value="">Todos</option>${store.get("portais").map((pt) => `<option value="${esc(pt.id)}" ${histPortal === pt.id ? "selected" : ""}>${esc(pt.sigla)}${pt.nome ? ` — ${esc(pt.nome)}` : ""}</option>`).join("")}<option value="__sem" ${histPortal === "__sem" ? "selected" : ""}>Sem portal</option></select>${histDe || histAte || histPortal ? `<button class="btn btn-ghost btn-sm" data-hist-limpar-datas>Limpar</button>` : ""}</div>
    </div>` + (mostrarLst.length ? `<div class="card-body flush"><div class="table-wrap"><table><thead><tr>${th("analise", "Análise")}<th>Licitação</th>${th("disputa", "Disputa")}${th("portal", "Portal")}${th("orgao", "Órgão")}${th("itens", "Itens", "num")}${th("corr", "Correspondência")}${th("situacao", "Situação")}<th></th></tr></thead><tbody>
    ${mostrarLst.map((a) => { const L = a.resumo || {}; const n = (a.itens || []).length, c = (a.correspondencia || []).filter((x) => x.produtoId).length;
      return `<tr class="${ultima?.id === a.id ? "row-active" : ""}"><td>${fmtDc(dataLocal(a.criadoEm))}<div class="muted" style="font-size:11px">${esc((a.usuario || "").split("@")[0])}</div></td><td><div style="display:flex;align-items:center;gap:4px"><strong>${esc(modalidadeCurta(L.modalidade))} ${esc(numeroCurto(L.numero) || "—")}</strong>${podeEditar() ? `<button class="icon-btn sm" data-orgao-de="${esc(a.id)}" data-aba-lic title="Corrigir modalidade, número e data da sessão" style="flex:none">${icon("edit")}</button>` : ""}</div></td><td style="white-space:nowrap">${disputa(L)}</td><td style="font-size:12.5px">${podeEditar() ? `<select class="input input-sm" data-portal-de="${esc(a.id)}" title="Portal da disputa" style="max-width:150px;font-size:12px;height:28px;padding:0 6px"><option value="">—</option>${store.get("portais").map((pt) => `<option value="${esc(pt.id)}" ${L.portalId === pt.id || (!L.portalId && portalDe(L) && (normTxt(portalDe(L)).includes(normTxt(pt.sigla)) || (pt.nome && normTxt(pt.nome).includes(normTxt(portalDe(L)))))) ? "selected" : ""}>${esc(pt.sigla)}${pt.nome ? ` — ${esc(pt.nome)}` : ""}</option>`).join("")}${portalDe(L) && !L.portalId && !store.get("portais").some((pt) => normTxt(portalDe(L)).includes(normTxt(pt.sigla)) || (pt.nome && normTxt(pt.nome).includes(normTxt(portalDe(L))))) ? `<option value="__txt" selected>${esc(portalDe(L))} (não cadastrado)</option>` : ""}</select>` : esc(portalDe(L) || "—")}</td><td><div style="display:flex;align-items:flex-start;gap:4px"><div><span title="${esc(L.orgao || "")}">${esc((L.orgao || "—").slice(0, 50))}${(L.orgao || "").length > 50 ? "…" : ""}</span><div class="muted" style="font-size:11px">${esc([L.municipio, L.estado].filter(Boolean).join("/"))}</div></div>${podeEditar() ? `<button class="icon-btn sm" data-orgao-de="${esc(a.id)}" title="Editar órgão, município e UF" style="flex:none">${icon("edit")}</button>` : ""}</div></td><td class="num">${n}</td><td>${a.correspondencia ? tag(`${c}/${n}`, c === n && n ? "tag-green" : "tag-amber") : `<span class="muted">—</span>`}</td><td>${criadaValida(a) ? tag(`Proposta #${propostaCriada(a).num}`, "tag-teal") : a.criada ? tag("Proposta excluída", "tag-amber") : n ? tag("Analisado", "tag-blue") : tag("Sem itens", "tag-gray")}</td><td style="white-space:nowrap"><button class="btn btn-ghost btn-sm" data-abrir="${esc(a.id)}">Abrir</button> <button class="btn btn-ghost btn-sm btn-icon" data-excluir="${esc(a.id)}" title="Excluir análise">${icon("trash")}</button></td></tr>`; }).join("")}
  </tbody></table></div></div>` : `<div class="card-body"><p class="muted" style="margin:0;font-size:13px">${todas.length ? "Nenhuma análise corresponde à busca." : "As análises feitas a partir de agora ficam guardadas aqui."}</p></div>`);
  const inp = box.querySelector("#hist-busca"); if (inp) { inp.addEventListener("input", () => { histBusca = inp.value; const pos = inp.selectionStart; historico(el); const n = box.querySelector("#hist-busca"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }); }
  box.querySelectorAll("[data-hist-sit]").forEach((b) => b.addEventListener("click", () => { histSit = b.dataset.histSit; historico(el); }));
  box.querySelectorAll("[data-orgao-de]").forEach((b) => b.addEventListener("click", () => editarOrgaoAnalise(b.dataset.orgaoDe, el)));
  box.querySelectorAll("[data-portal-de]").forEach((sel) => sel.addEventListener("change", async () => { const a = store.find("analises", sel.dataset.portalDe); if (!a) return; const pt = store.find("portais", sel.value); const resumo = { ...(a.resumo || {}), portalId: pt ? pt.id : "", portal: pt ? pt.sigla : (sel.value === "__txt" ? a.resumo?.portal : "") };
    await store.setItem("analises", { ...a, resumo }); if (ultima?.id === a.id) ultima.resumo = resumo; toast(pt ? `Portal: ${pt.sigla}.` : "Portal removido."); }));
  box.querySelector("#hist-de")?.addEventListener("change", (e) => { histDe = e.target.value; if (histDe && !histOrd.startsWith("disputa")) { histOrd = "disputa"; histDir = "asc"; } historico(el); });
  box.querySelector("#hist-ate")?.addEventListener("change", (e) => { histAte = e.target.value; historico(el); });
  box.querySelector("#hist-portal")?.addEventListener("change", (e) => { histPortal = e.target.value; historico(el); });
  box.querySelector("[data-hist-limpar-datas]")?.addEventListener("click", () => { histDe = ""; histAte = ""; histPortal = ""; historico(el); });
  box.querySelectorAll("[data-hist-ord]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); const k = b.dataset.histOrd; if (histOrd === k) histDir = histDir === "asc" ? "desc" : "asc"; else { histOrd = k; histDir = k === "analise" ? "desc" : "asc"; } historico(el); }));
}
const linhasCorr = () => (ultima?.itens || []).map((it) => { const c = (ultima.correspondencia || []).find((x) => String(x.item) === String(it.item)); const p = c?.produtoId ? store.find("produtos", c.produtoId) : null; return { it, c, p }; });
async function casar(el) {
  if (!ultima || casando) return; casando = true; mostrar(el);
  try {
    const itens = ultima.itens.map((it) => { const { familia, candidatos, exclusao } = candidatosPara(it); return { item: it.item, descricao: it.descricao, unidade: it.unidade, quantidade: it.quantidade, marcaReferencia: it.marcaReferencia, familia, candidatos, exclusao }; });
    // Em lotes de até 10 itens, em paralelo: respostas curtas (sem risco de corte) e mais rápido
    const LOTE = 10; const lotes = []; for (let i = 0; i < itens.length; i += LOTE) lotes.push(itens.slice(i, i + LOTE));
    const prog = el.querySelector("#corr-prog"); let feitos = 0;
    const partes = await Promise.all(lotes.map(async (lote) => { const r = await casarItens(lote, { regras: getRegras(), modelo, prompt: getPrompts().casar }); feitos += lote.length; if (prog) prog.textContent = `${feitos}/${itens.length} itens…`; return r; }));
    const todos = partes.flatMap((r) => r.itens || []); const metas = partes.map((r) => r.meta || {});
    const meta = { modelo: metas[0]?.modelo || "", tokensEntrada: metas.reduce((a, m) => a + (m.tokensEntrada || 0), 0), tokensSaida: metas.reduce((a, m) => a + (m.tokensSaida || 0), 0), segundos: Math.max(...metas.map((m) => m.segundos || 0)), chamadas: lotes.length };
    // Casa a resposta com o item: número igual → número normalizado ("037"/"Item 37") → posição no lote (mesma quantidade)
    const achar = (it, idx, lote) => todos.find((x) => String(x.item) === String(it.item)) || todos.find((x) => numItem(x.item) && numItem(x.item) === numItem(it.item)) || (lote && lote.resp.length === lote.itens.length ? lote.resp[idx] : null);
    const porLote = []; lotes.forEach((lt, li) => lt.forEach((it, idx) => porLote.push({ it, idx, lote: { itens: lt, resp: partes[li]?.itens || [] } })));
    console.log("correspondência: itens enviados", itens.map((i) => i.item), "devolvidos", todos.map((c) => c.item));
    ultima.correspondencia = porLote.map(({ it, idx, lote }) => { if (it.exclusao) return { item: String(it.item), produtoId: "", confianca: "nenhuma", justificativa: it.exclusao }; const c = achar(it, idx, lote); return c ? { ...c, item: String(it.item) } : { item: String(it.item), produtoId: "", confianca: "nenhuma", justificativa: "A IA não devolveu resposta para este item — use Refazer ou escolha manualmente.", observacao: "" }; });
    const semResposta = ultima.correspondencia.filter((c) => /não devolveu resposta/.test(c.justificativa || ""));
    ultima.metaCorr = meta; registrarUso(ultima, "correspondencia", meta); ultima.candidatosEnviados = itens.reduce((s, i) => s + i.candidatos.length, 0);
    await salvarAnalise(); toast(semResposta.length ? `Correspondência concluída, mas ${semResposta.length} item(ns) ficaram sem resposta da IA.` : "Correspondência concluída.", semResposta.length ? "aviso" : "ok", 6000);
  } catch (e) { toast(e.message, "erro", 8000); }
  casando = false; mostrar(el);
}
function abaCorr(r) {
  const L = r.resumo || {}; const linhas = linhasCorr(); const tem = !!r.correspondencia;
  const CONF = { alta: "tag-green", media: "tag-amber", baixa: "tag-orange", nenhuma: "tag-red" };
  if (!tem) return `<div class="card"><div class="card-body" style="text-align:center;padding:36px"><p class="muted" style="margin:0 0 14px">Para cada item do edital, o sistema separa os produtos da mesma família e a IA escolhe o mais aderente, aplicando as regras de <strong>Parâmetros</strong>. Você confirma ou troca.</p><button class="btn btn-primary" data-act="casar" ${casando || !r.itens?.length ? "disabled" : ""}>${icon("bulb")} ${casando ? "Casando itens…" : `Casar ${r.itens?.length || 0} item(ns) com o cadastro`}</button>${casando ? `<p id="corr-prog" class="muted" style="margin:10px 0 0;font-size:13px">Enviando…</p>` : ""}</div></div>`;
  const m = r.metaCorr || {};
  return `
    <div class="card"><div class="card-head"><h2>Correspondência item → produto RLUX</h2><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-ghost btn-sm" data-act="effecti" title="Sobe a planilha exportada da Effecti e devolve preenchida">${icon("upload")} Preencher planilha da Effecti</button><input type="file" id="effecti-file" accept=".xlsx,.xls" hidden><button class="btn btn-ghost btn-sm" data-act="disputa" title="Sobe a planilha de disputa da Effecti e devolve com o Valor limite = lance mínimo (piso)">${icon("upload")} Preencher lance mínimo (disputa)</button><input type="file" id="disputa-file" accept=".xlsx,.xls" hidden><button class="btn btn-ghost btn-sm" data-act="excel-corr">${icon("download")} Excel</button><button class="btn btn-ghost btn-sm" data-act="casar" ${casando ? "disabled" : ""}>${icon("refresh")} Refazer</button></div></div>
    <div class="card-body flush"><div class="table-wrap"><table><thead><tr><th>Item</th><th style="min-width:260px">Descrição no edital</th><th style="min-width:300px">Nosso produto</th><th>Conf.</th><th class="num">Custo</th><th class="num">Piso${notaEncargo(ufUltima()) ? `<div class="muted" style="font-size:10px;font-weight:400">${esc(notaEncargo(ufUltima()))}</div>` : ""}</th><th class="num">Ref. edital</th><th>Histórico</th></tr></thead><tbody>
    ${linhas.map(({ it, c, p }) => { const h = p ? historicoProduto(p.id, L.orgao) : {}; const ref = it.precoReferencia; const ps = p ? pisoUF(p.custo) : null;
      return `<tr data-item="${esc(it.item)}"><td>${podeEditar() ? `<input type="text" class="input input-sm" data-num-item="${esc(it.item)}" value="${esc(it.item)}" title="Número do item no portal (editável)" style="width:64px;font-weight:700;padding:2px 6px;height:28px">` : `<strong>${esc(it.item)}</strong>`}${it.quantidade != null ? `<div class="muted" style="font-size:11px">${fmtNum(it.quantidade)} ${esc(it.unidade || "")}</div>` : ""}</td>
        <td style="font-size:12.5px">${esc(it.descricao)}</td>
        <td><div class="corr-ssel" data-item="${esc(it.item)}"></div><div class="muted" style="font-size:11.5px;margin-top:3px">${esc(c?.justificativa || "")}${c?.observacao ? ` <span style="color:var(--amber-txt)">· ${esc(c.observacao)}</span>` : ""}</div></td>
        <td>${tag(c?.confianca || "nenhuma", CONF[c?.confianca] || "tag-red")}</td>
        <td class="num">${p ? `${fmt(p.custo)}${custoVencido(p) ? `<div style="font-size:10.5px;color:var(--red)">custo vencido</div>` : ""}` : "—"}</td>
        <td class="num"><strong>${ps != null ? fmt(ps) : "—"}</strong></td>
        <td class="num" style="${ref != null && ps != null && ref < ps ? "color:var(--red);font-weight:600" : ""}">${ref != null ? fmt(ref) : "—"}${ref != null && ps != null && ref < ps ? `<div style="font-size:10.5px">abaixo do piso</div>` : ""}</td>
        <td class="muted" style="font-size:11.5px">${h.orgao ? `Neste órgão: <strong>${fmt(h.orgao.preco)}</strong> (${fmtD(h.orgao.data)})<br>` : ""}${h.geral ? `Último: ${fmt(h.geral.preco)} · ${esc(h.geral.licit || "")}` : (p ? "sem histórico" : "")}</td></tr>`; }).join("")}
    </tbody></table></div></div></div>
    ${podeEditar() && !criadaValida(r) ? `<div style="display:flex;justify-content:flex-end;margin-top:12px"><button class="btn btn-primary" data-act="nova-licitacao">${icon("plus")} ${r.criada ? "Gerar proposta novamente — a anterior foi excluída" : "Nova licitação — criar licitação e proposta com estes itens"}</button></div>` : criadaValida(r) ? `<div class="info-box" style="margin-top:12px"><div><div class="k">Criado</div>Licitação ${esc(r.criada.numero)} e proposta #${r.criada.num} (rascunho gerado por IA). <a href="#propostas">Abrir Propostas</a></div></div>` : ""}
    <p class="muted" style="font-size:11.5px;margin-top:8px">${esc(m.modelo || "")} · ${fmtNum(m.tokensEntrada)} tokens lidos · ${fmtNum(m.tokensSaida)} gerados · ${m.segundos || 0}s · ${r.candidatosEnviados || 0} candidato(s) enviados · piso = custo ÷ ${(1 - (getCfg().simples + getCfg().fretePct + getCfg().lucroMin) / 100).toFixed(4)}</p>`;
}
function ligarCorr(el) {
  // nº do item editável (a numeração do portal pode diferir da do edital)
  el.querySelectorAll("[data-num-item]").forEach((inp) => inp.addEventListener("change", async () => {
    const antigo = inp.dataset.numItem, novo = inp.value.trim(); if (!novo || novo === antigo) { inp.value = antigo; return; }
    if ((ultima.itens || []).some((x) => String(x.item) === novo)) { toast(`Já existe um item ${novo} nesta análise.`, "erro"); inp.value = antigo; return; }
    const it = (ultima.itens || []).find((x) => String(x.item) === antigo); if (it) it.item = novo;
    (ultima.correspondencia || []).filter((c) => String(c.item) === antigo).forEach((c) => { c.item = novo; });
    inp.dataset.numItem = novo; inp.closest("tr").dataset.item = novo;
    await salvarAnalise(); toast(`Item ${antigo} renumerado para ${novo}.`);
  }));
  const opcoes = store.get("produtos").map((p) => ({ id: p.id, label: `${p.preferido ? "★ " : ""}${p.codigo} — ${p.nome}`, sub: p.descricaoTecnica || "", extra: p.marca })).sort((a, b) => a.label.localeCompare(b.label));
  el.querySelectorAll(".corr-ssel").forEach((host) => { const item = host.dataset.item; const c = (ultima.correspondencia || []).find((x) => x.item === item);
    const sel = ssel(host, { placeholder: "Nenhum produto — buscar…", itens: opcoes, value: c?.produtoId || "", disabled: !podeEditar(), onSelect: (id) => { const cc = (ultima.correspondencia ||= []).find((x) => x.item === item); if (cc) { cc.produtoId = id; cc.confianca = id ? "alta" : "nenhuma"; cc.justificativa = id ? "Escolhido manualmente" : "Sem produto"; } else ultima.correspondencia.push({ item, produtoId: id, confianca: "alta", justificativa: "Escolhido manualmente" }); salvarAnalise(); mostrar(el); } });
    if (!c?.produtoId && c?.alternativas?.length) sel.enable(`Sugestões: ${c.alternativas.map((id) => store.find("produtos", id)?.codigo).filter(Boolean).join(", ")} — buscar…`); });
}

// Habilitação × data da sessão: cruza os Documentos de habilitação cadastrados com a data da sessão do edital
function blocoHabilitacao(L) {
  const docs = store.get("documentos"); if (!docs.length) return "";
  const dataSessao = isoOk(L.dataSessao) ? L.dataSessao.slice(0, 10) : "";
  const { problemas, ok } = docsParaData(docs, dataSessao || hojeIso());
  const cor = problemas.some((p) => /vencido|sem anexo/.test(p.motivo)) ? "var(--red)" : problemas.length ? "var(--orange)" : "var(--green)";
  return `<div class="card" style="margin-bottom:16px;border-left:3px solid ${cor}"><div class="card-body" style="font-size:13px;padding:10px 14px"><strong>Habilitação × data da sessão${dataSessao ? ` (${fmtD(dataSessao)})` : " (data não informada — comparado com hoje)"}</strong>
    <div style="margin-top:4px">${problemas.length ? problemas.map((p) => `⚠ ${esc(p.d.nome.split(" (")[0])} <span style="color:${/vencido|sem anexo/.test(p.motivo) ? "var(--red)" : "var(--orange)"}">${esc(p.motivo)}</span>${p.d.site ? ` <a href="${esc(p.d.site)}" target="_blank" rel="noopener" style="font-size:12px">renovar ↗</a>` : ""}`).join(" · ") + ` · demais ${ok} documento(s) válidos.` : `✓ Os ${ok} documentos cadastrados estão válidos para a data.`} <a href="#documentos" style="font-size:12px">ver documentos</a></div></div></div>`;
}
function abaEdital(r, L) {
  const linha = (k, v, base) => `<tr><td style="width:220px"><strong>${k}</strong></td><td style="${NAO_LOC.test(v || "") ? "color:var(--muted)" : ""}">${esc(v || "—")}</td><td class="muted" style="font-size:12px;width:240px">${esc(base || "")}</td></tr>`;
  const entrega = `${L.entrega || "—"}${L.multiplosEnderecos ? " — múltiplos endereços" : ""}${L.entregaDetalhe ? ` (${L.entregaDetalhe})` : ""}`;
  const extras = [L.criterioJulgamento ? `Julgamento: ${L.criterioJulgamento}` : "", L.srp === true ? "Registro de preços" : L.srp === false ? "Não é registro de preços" : "", L.valorEstimado ? `Valor estimado: ${L.valorEstimado}` : ""].filter(Boolean);
  const hab = blocoHabilitacao(L);
  const orgaoRel = acharOrgao(L);
  const faixa = orgaoRel ? faixaOrgao(orgaoRel) : "";
  return `${faixa}${hab}
    <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Resumo</h2>${extras.length ? `<span class="muted" style="font-size:12.5px">${esc(extras.join(" · "))}</span>` : ""}</div><div class="card-body flush"><div class="table-wrap"><table><thead><tr><th>Campo</th><th>Resposta</th><th>Base no edital</th></tr></thead><tbody>
      ${linha("Órgão", `${L.orgao || "—"}${L.uasg && !NAO_LOC.test(L.uasg) ? ` (UASG ${L.uasg})` : ""}${cnpjDigitos(L.cnpj) ? ` · CNPJ ${cnpjFormatado(L.cnpj)}` : ""}`, orgaoRel ? (relacaoDe(orgaoRel).nivel === "normal" ? "Órgão cadastrado, sem ressalvas" : "") : "Órgão ainda não cadastrado — será criado ao criar a licitação").replace("</td></tr>", `${orgaoRel && podeEditar() ? ` <button type="button" class="btn btn-ghost btn-sm" data-org-anotar="${esc(orgaoRel.id)}" title="Classificar o órgão (atenção / evitar), marcar motivos e anotar no histórico interno">Classificar órgão</button>` : ""}</td></tr>`)}
      ${portalDe(L) ? linha("Portal da disputa", portalDe(L)) : ""}
      ${contatosIA(L).length ? linha("Contatos", contatosIA(L).map((c) => [c.nome, c.cargo, c.email, c.telefone].filter(Boolean).join(" · ")).join("; ")) : ""}
      ${linha("Nº do pregão / dispensa", `${modalidadeCurta(L.modalidade)} ${numeroCurto(L.numero) || ""}`)}
      ${linha("Município / UF", [L.municipio, L.estado].filter(Boolean).join(" / "))}
      ${linha("Validade da proposta", L.validadeProposta, L.validadeBase)}
      ${linha("Exige amostra", L.exigeAmostra, L.amostraBase)}
      ${linha("Endereço de entrega", entrega, L.entregaBase)}
      ${linha("Garantia contratual", L.garantiaContratual, L.garantiaBase)}
    </tbody></table></div></div></div>
    ${(r.documentacaoEspecial || []).length ? `<div class="card" style="margin-bottom:16px;border-left:3px solid var(--red)"><div class="card-head"><h2>Documentação especial (risco de inabilitação)</h2></div><div class="card-body flush"><div class="table-wrap"><table><thead><tr><th>Documento</th><th style="width:140px">Fase</th><th style="width:220px">Cláusula</th></tr></thead><tbody>
      ${r.documentacaoEspecial.map((d) => `<tr><td><strong>${esc(d.documento)}</strong></td><td>${esc(d.fase || "")}</td><td class="muted" style="font-size:12px">${esc(d.clausula || "")}${d.pagina ? ` · pág. ${d.pagina}` : ""}</td></tr>`).join("")}</tbody></table></div></div></div>` : ""}
    ${(r.observacoes || []).length ? `<div class="card"><div class="card-head"><h2>Observações</h2></div><div class="card-body"><ul style="margin:0;padding-left:18px;font-size:13.5px">${r.observacoes.map((o) => `<li>${esc(o)}</li>`).join("")}</ul></div></div>` : ""}`;
}

function abaItens(r) {
  const itens = r.itens || [], aud = r.auditoria || [];
  const total = itens.reduce((s, i) => s + (i.quantidade || 0) * (i.precoReferencia || 0), 0);
  return `
    ${aud.length ? `<div class="info-box" style="margin-bottom:12px;border-color:var(--amber)"><div><div class="k">Ocorrências não classificadas — confira se são itens licitados</div>${aud.map((a) => `${esc(a.familia)}: “${esc(a.termo)}” na pág. ${a.pagina}`).join(" · ")}</div></div>` : ""}
    <div class="card"><div class="card-head"><h2>Itens das famílias RLUX</h2>${total ? `<span class="muted">Referência total: <strong>${fmt(total)}</strong></span>` : ""}</div><div class="card-body flush">
      ${itens.length ? `<div class="table-wrap"><table><thead><tr><th>Item</th><th>Descrição no edital</th><th>Un.</th><th class="num">Qtd</th><th class="num">Ref. unit.</th><th class="num">Ref. total</th><th>ME/EPP</th><th>Família</th><th>Pág.</th></tr></thead><tbody>
      ${itens.map((i) => `<tr><td><strong>${esc(i.item)}</strong>${i.numeroPortal ? `<div class="muted" style="font-size:11px" title="Número do item no portal">${esc(i.numeroPortal)}</div>` : ""}${i.lote ? `<div class="muted" style="font-size:11px">Lote ${esc(i.lote)}</div>` : ""}</td><td style="max-width:420px">${esc(i.descricao)}${i.marcaReferencia ? `<div class="muted" style="font-size:11px">Ref.: ${esc(i.marcaReferencia)}${i.aceitaSimilar ? " (ou similar)" : ""}</div>` : ""}</td><td>${esc(i.unidade || "—")}</td><td class="num">${i.quantidade != null ? fmtNum(i.quantidade) : "—"}</td><td class="num">${i.precoReferencia != null ? fmt(i.precoReferencia) : "—"}</td><td class="num">${i.quantidade != null && i.precoReferencia != null ? fmt(i.quantidade * i.precoReferencia) : "—"}</td><td>${i.exclusivoMeEpp ? tag(i.exclusivoMeEpp, "tag-purple") : ""}</td><td class="muted" style="font-size:12px">${esc(i.familia || "")}</td><td class="muted">${i.pagina || ""}</td></tr>`).join("")}</tbody></table></div>` : vazio("Nenhum item das famílias RLUX neste edital")}
    </div></div>`;
}

function textoResumo(r) {
  const L = r.resumo || {};
  return [`${L.orgao || ""}${L.uasg && !NAO_LOC.test(L.uasg) ? " (UASG " + L.uasg + ")" : ""}`, `${modalidadeCurta(L.modalidade)} nº ${numeroCurto(L.numero) || "—"} — ${[L.municipio, L.estado].filter(Boolean).join("/")}`, L.dataSessao ? `Sessão: ${fmtD(L.dataSessao)} ${L.horaSessao || ""}` : "", "",
    `Validade da proposta: ${L.validadeProposta || "—"}${L.validadeBase ? ` [${L.validadeBase}]` : ""}`, `Exige amostra: ${L.exigeAmostra || "—"}${L.amostraBase ? ` [${L.amostraBase}]` : ""}`,
    `Entrega: ${L.entrega || "—"}${L.multiplosEnderecos ? " — múltiplos endereços" : ""}${L.entregaDetalhe ? ` (${L.entregaDetalhe})` : ""}${L.entregaBase ? ` [${L.entregaBase}]` : ""}`, `Garantia contratual: ${L.garantiaContratual || "—"}${L.garantiaBase ? ` [${L.garantiaBase}]` : ""}`, "",
    (r.documentacaoEspecial || []).length ? "DOCUMENTAÇÃO ESPECIAL:\n" + r.documentacaoEspecial.map((d) => `- ${d.documento} (${d.fase}${d.clausula ? ", " + d.clausula : ""}${d.pagina ? ", pág. " + d.pagina : ""})`).join("\n") : "",
    (r.itens || []).length ? `\nITENS (${r.itens.length}):\n` + r.itens.map((i) => `${i.item} | ${i.descricao} | ${i.quantidade ?? ""} ${i.unidade || ""} | ${i.precoReferencia != null ? fmt(i.precoReferencia) : ""}`).join("\n") : "",
  ].filter((x) => x !== null).join("\n");
}

// ---------- Etapa D: "Nova licitação" — cria órgão (se preciso), licitação e proposta-rascunho ----------
const normTxt = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
// Portal da disputa: campo "portal" da análise ou, nas análises antigas, reconhecido no texto do resumo
// Reconhecimento conservador (só análises antigas, sem o campo "portal"): nomes completos ou domínios; siglas só como palavra inteira
const PORTAIS_RE = [
  [/compras\.gov\.br|comprasnet|compras ?governamentais/i, "Compras.gov.br"],
  [/portal ?de ?compras ?p[úu]blicas|portaldecompraspublicas/i, "Portal de Compras Públicas"],
  [/bolsa ?de ?licita[çc][õo]es|\bbll\b|bllcompras/i, "BLL"],
  [/bolsa ?nacional ?de ?compras|\bbnc\b/i, "BNC"],
  [/licitanet/i, "Licitanet"],
  [/licitar ?digital/i, "Licitar Digital"],
  [/bolsa ?eletr[ôo]nica ?de ?compras|\bbec\b/i, "BEC/SP"],
  [/licita[çc][õo]es-e\b|licitacoes-e\.com/i, "Licitações-e"],
  [/bbmnet/i, "BBMNET"],
  [/banrisul/i, "Pregão Online Banrisul"],
  [/\bpncp\b/i, "PNCP"],
];
function portalDe(L) {
  if (!L) return "";
  if (L.portalId) { const pt = store.find("portais", L.portalId); if (pt) return pt.sigla; }
  if (L.portal && !NAO_LOC.test(L.portal)) return String(L.portal).trim();
  const txt = [L.dataSessaoBase, L.horaSessao, L.observacoes, L.objeto, L.entregaBase, L.validadeBase].filter(Boolean).join(" \n ");
  const hit = PORTAIS_RE.find(([re]) => re.test(txt));
  return hit ? hit[1] : "";
}
const limparNaoLoc = (v) => (!v || NAO_LOC.test(String(v))) ? "" : String(v).trim();
// Contatos que a IA achou no edital, já limpos
function contatosIA(L) {
  return (Array.isArray(L.contatos) ? L.contatos : []).map((c) => ({ nome: limparNaoLoc(c.nome), cargo: limparNaoLoc(c.cargo), email: limparNaoLoc(c.email).toLowerCase(), telefone: limparNaoLoc(c.telefone) })).filter((c) => c.email || c.telefone || c.nome);
}
// Órgão já cadastrado: preenche CNPJ/UASG/município se estiverem vazios e acrescenta contatos novos (por e-mail/telefone)
async function complementarOrgao(id, L) {
  const o = store.find("orgaos", id); if (!o) return;
  const novo = { ...o }; let mudou = false;
  const preencher = (k, val) => { if (!novo[k] && val) { novo[k] = val; mudou = true; } };
  preencher("cnpj", cnpjFormatado(limparNaoLoc(L.cnpj))); preencher("uasg", limparNaoLoc(L.uasg)); preencher("municipio", limparNaoLoc(L.municipio)); preencher("estado", limparNaoLoc(L.estado));
  const atuais = Array.isArray(o.contatos) ? o.contatos : []; const chave = (c) => (c.email || "").toLowerCase() || (c.telefone || "").replace(/\D/g, "");
  const tem = new Set(atuais.map(chave).filter(Boolean)); const add = contatosIA(L).filter((c) => chave(c) && !tem.has(chave(c)));
  if (add.length) { novo.contatos = [...atuais, ...add]; mudou = true; }
  if (mudou) await store.setItem("orgaos", novo);
}
// A proposta gerada ainda existe? (o usuário pode tê-la excluído para refazer)
const propostaCriada = (r) => r?.criada ? (store.get("propostas").find((p) => p.licitacaoId === r.criada.licId && p.origemIA) || store.get("propostas").find((p) => p.licitacaoId === r.criada.licId) || null) : null;
const criadaValida = (r) => !!propostaCriada(r);
function acharOrgao(L) {
  const orgs = store.get("orgaos"); const uasg = String(L.uasg || "").replace(/\D/g, "");
  const dig = cnpjDigitos(L.cnpj); if (dig) { const o = orgs.find((x) => cnpjDigitos(x.cnpj) === dig); if (o) return o; }
  if (uasg && !NAO_LOC.test(L.uasg || "")) { const o = orgs.find((x) => String(x.uasg || "").replace(/\D/g, "") === uasg); if (o) return o; }
  const n = normTxt(L.orgao); if (!n) return null;
  return orgs.find((x) => normTxt(x.nome) === n) || orgs.find((x) => { const m = normTxt(x.nome); return m.length > 12 && (n.includes(m) || m.includes(n)) && (!L.estado || !x.estado || x.estado === L.estado); }) || null;
}
function precoInicial(it, p, L) {
  const cfg = getCfg(); const ps = p ? pisoUF(p.custo) : 0;
  if (it.precoReferencia != null && it.precoReferencia > 0) return { preco: +(it.precoReferencia * (1 - (cfg.descontoRef || 0) / 100)).toFixed(2), origem: "referência do edital", abaixoPiso: it.precoReferencia < ps };
  const h = p ? historicoProduto(p.id, L.orgao) : {};
  if (h.orgao?.preco) return { preco: +Math.max(h.orgao.preco, ps).toFixed(2), origem: "último preço neste órgão", abaixoPiso: h.orgao.preco < ps };
  if (h.geral?.preco) return { preco: +Math.max(h.geral.preco, ps).toFixed(2), origem: "último preço praticado", abaixoPiso: h.geral.preco < ps };
  return { preco: +(ps * 1.15).toFixed(2), origem: "piso + 15% (sem referência nem histórico)", abaixoPiso: false };
}
function novaLicitacao(el) {
  const r = ultima; if (!r) return; const L = r.resumo || {}; const linhas = linhasCorr().filter((x) => x.p);
  if (!linhas.length) return toast("Nenhum item com produto escolhido. Casar os itens primeiro.", "erro");
  const orgaoEx = acharOrgao(L); const portais = store.get("portais");
  const portalTxt = normTxt(portalDe(L)); const portalIni = (L.portalId && portais.some((pt) => pt.id === L.portalId)) ? L.portalId : portais.find((pt) => portalTxt && (portalTxt.includes(normTxt(pt.sigla)) || (pt.nome && (portalTxt.includes(normTxt(pt.nome)) || normTxt(pt.nome).includes(portalTxt)))))?.id || "";
  const tipoIni = TIPOS.find((t) => normTxt(t) === normTxt(modalidadeCurta(L.modalidade))) || TIPOS[0];
  const precos = linhas.map(({ it, p }) => precoInicial(it, p, L));
  let orgSel;
  formModal({
    titulo: "Nova licitação a partir da análise", largura: "xl", salvarTexto: "Criar licitação e proposta",
    corpo: `
      <div class="form-section">Órgão</div>
      ${orgaoEx ? `<div class="info-box"><div><div class="k">Órgão já cadastrado</div><strong>${esc(toTitleCase(orgaoEx.nome))}</strong>${orgaoEx.uasg ? " · UASG " + esc(orgaoEx.uasg) : ""}${orgaoEx.municipio ? " · " + esc(orgaoEx.municipio) + "/" + esc(orgaoEx.estado || "") : ""}<div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn btn-ghost btn-sm" data-org-renomear>Corrigir nome</button><button type="button" class="btn btn-ghost btn-sm" data-org-trocar>Usar outro órgão</button><button type="button" class="btn btn-ghost btn-sm" data-org-novo>Adicionar novo órgão</button></div></div></div><input type="hidden" name="orgaoId" value="${esc(orgaoEx.id)}">
           <div id="org-renomear" hidden>${linha(campo("Novo nome do órgão (altera o cadastro em Órgãos)", inputTxt("orgaoNomeNovo", orgaoEx.nome || "")))}</div>
           <div id="org-trocar" hidden>${linha(`<div class="field"><span>Órgão a usar no lugar</span><div id="org-ssel"></div></div>`)}</div>
           <div id="org-novo" hidden><div class="muted" style="font-size:12px;margin:4px 0 6px">Será criado um novo cadastro em Órgãos com os dados abaixo (o atual fica como está).</div>
             ${linha(campo("Nome do órgão", inputTxt("orgaoNome", L.orgao || "")), campo("UASG", inputTxt("orgaoUasg", NAO_LOC.test(L.uasg || "") ? "" : L.uasg || "")), campo("Município", inputTxt("orgaoMunicipio", L.municipio || "")), campo("UF", select("orgaoEstado", [["", "—"], ...UFS.map((u) => [u, u])], L.estado || "")))}
             ${linha(campo("CNPJ", inputTxt("orgaoCnpj", cnpjFormatado(limparNaoLoc(L.cnpj)))))}</div>`
        : `<div class="info-box" style="border-color:var(--amber)"><div><div class="k">Órgão não encontrado no cadastro</div>Será criado com os dados abaixo — ou escolha um existente.</div></div>
           ${linha(`<div class="field"><span>Usar órgão existente (opcional)</span><div id="org-ssel"></div></div>`)}
           ${linha(campo("Nome do órgão", inputTxt("orgaoNome", L.orgao || "")), campo("UASG", inputTxt("orgaoUasg", NAO_LOC.test(L.uasg || "") ? "" : L.uasg || "")), campo("Município", inputTxt("orgaoMunicipio", L.municipio || "")), campo("UF", select("orgaoEstado", [["", "—"], ...UFS.map((u) => [u, u])], L.estado || "")))}
           ${linha(campo("CNPJ", inputTxt("orgaoCnpj", cnpjFormatado(limparNaoLoc(L.cnpj)))))}`}
      ${contatosIA(L).length ? `<div class="info-box"><div><div class="k">Contatos encontrados no edital</div>${contatosIA(L).map((c) => esc([c.nome, c.cargo, c.email, c.telefone].filter(Boolean).join(" · "))).join("<br>")}<div class="muted" style="font-size:11.5px;margin-top:4px">${orgaoEx ? "Serão acrescentados ao órgão (sem duplicar e-mails já cadastrados)." : "Serão gravados no órgão criado."}</div></div></div>` : ""}
      <div class="form-section">Licitação</div>
      ${r.criada?.licId && store.find("licitacoes", r.criada.licId) ? `<div class="info-box" style="border-color:var(--amber)"><div><div class="k">Licitação já existe</div>A licitação ${esc(store.find("licitacoes", r.criada.licId).numero || "")} foi criada na primeira vez; agora será gerada apenas uma nova proposta nela (os campos abaixo não a alteram).</div></div>` : ""}
      ${linha(campo("Tipo", select("tipo", TIPOS, tipoIni)), campo("Número", inputTxt("numero", numeroCurto(L.numero) || "", "required")), campo("Data da sessão", inputData("data", L.dataSessao || "")), campo("Portal", select("portalId", [["", "—"], ...portais.map((pt) => [pt.id, pt.sigla])], portalIni)))}
      <div class="form-section">Proposta inicial — ${linhas.length} item(ns) <span class="muted" style="font-weight:400">preço = referência do órgão; sem referência, histórico; sem histórico, piso + 15%. Ajuste aqui ou depois em Propostas.</span></div>
      <div class="table-wrap"><table><thead><tr><th>Item</th><th>Produto</th><th class="num">Qtd</th><th class="num">Custo</th><th class="num">Piso${notaEncargo(ufUltima()) ? `<div class="muted" style="font-size:10px;font-weight:400">${esc(notaEncargo(ufUltima()))}</div>` : ""}</th><th style="width:130px">Preço</th><th>Origem do preço</th></tr></thead><tbody>
        ${linhas.map(({ it, p, c }, i) => `<tr data-i="${i}"><td><strong>${esc(it.item)}</strong><div class="muted" style="font-size:11px;max-width:220px">${esc(it.descricao.slice(0, 70))}</div></td><td>${esc(p.codigo)} — ${esc(p.nome)}${c?.observacao ? `<div style="font-size:11px;color:var(--amber-txt)">${esc(c.observacao)}</div>` : ""}</td><td class="num"><input type="number" class="input input-sm" name="qtd_${i}" value="${it.quantidade ?? 1}" step="any" style="width:90px"></td><td class="num">${fmt(p.custo)}</td><td class="num">${fmt(pisoUF(p.custo))}</td><td><input type="number" class="input input-sm" name="preco_${i}" value="${precos[i].preco}" step="0.01" style="width:120px"></td><td class="muted" style="font-size:11.5px">${esc(precos[i].origem)}${precos[i].abaixoPiso ? ` <span style="color:var(--red)">· abaixo do piso</span>` : ""}</td></tr>`).join("")}
      </tbody></table></div>
      <p class="muted" style="font-size:12px;margin-top:8px">A proposta nasce com status "Em Andamento" e marcada como gerada por IA. Nada muda em registros existentes.</p>`,
    onAberto(form) { const host = form.querySelector("#org-ssel"); if (host) orgSel = ssel(host, { placeholder: "Buscar órgão cadastrado…", itens: opcoesOrgaos(), value: "", onSelect: () => {} });
      form.querySelector("[data-org-renomear]")?.addEventListener("click", () => { const b = form.querySelector("#org-renomear"); b.hidden = !b.hidden; if (!b.hidden) { form.querySelector("#org-trocar").hidden = true; orgSel?.setValue(""); form.elements.orgaoNomeNovo.focus(); } });
      form.querySelector("[data-org-trocar]")?.addEventListener("click", () => { const b = form.querySelector("#org-trocar"); b.hidden = !b.hidden; if (!b.hidden) { form.querySelector("#org-renomear").hidden = true; form.querySelector("#org-novo").hidden = true; orgSel?.focus(); } else orgSel?.setValue(""); });
      form.querySelector("[data-org-novo]")?.addEventListener("click", () => { const b = form.querySelector("#org-novo"); b.hidden = !b.hidden; if (!b.hidden) { form.querySelector("#org-renomear").hidden = true; form.querySelector("#org-trocar").hidden = true; orgSel?.setValue(""); form.elements.orgaoNome.focus(); } }); },
    async onSalvar(form) {
      const v = lerForm(form); if (!v.numero.trim()) throw new Error("Informe o número da licitação.");
      const criarNovo = orgaoEx && !form.querySelector("#org-novo")?.hidden;
      if (orgaoEx && !criarNovo && relacaoDe(orgaoEx).nivel === "evitar" && !await confirmar(`O órgão ${toTitleCase(orgaoEx.nome)} está marcado como EVITAR (${relacaoDe(orgaoEx).textos.join("; ") || "sem motivo informado"}). Criar a licitação e a proposta mesmo assim?`, { ok: "Criar mesmo assim", perigo: true })) throw new Error("Criação cancelada.");
      let orgaoId = criarNovo ? "" : (orgaoEx && !form.querySelector("#org-trocar")?.hidden && orgSel?.value) ? orgSel.value : (v.orgaoId || orgSel?.value || "");
      if (orgaoEx && orgaoId === orgaoEx.id && !form.querySelector("#org-renomear")?.hidden) { const novo = (v.orgaoNomeNovo || "").trim(); if (novo && novo !== orgaoEx.nome) { await store.setItem("orgaos", { ...store.find("orgaos", orgaoEx.id), nome: novo }); toast(`Órgão renomeado para "${novo}".`); } }
      if (!orgaoId) { if (!v.orgaoNome?.trim()) throw new Error("Informe o nome do órgão ou escolha um existente.");
        const dig = cnpjDigitos(v.orgaoCnpj); const dup = dig ? store.get("orgaos").find((x) => cnpjDigitos(x.cnpj) === dig) : null;
        if (dup) { orgaoId = dup.id; await complementarOrgao(orgaoId, L); toast(`Órgão já cadastrado com este CNPJ (${dup.nome}) — usado o existente.`, "aviso", 7000); } }
      if (!orgaoId) { orgaoId = newId(); await store.setItem("orgaos", { id: orgaoId, nome: v.orgaoNome.trim(), uasg: (v.orgaoUasg || "").trim(), municipio: (v.orgaoMunicipio || "").trim(), estado: v.orgaoEstado || "", cnpj: cnpjFormatado(v.orgaoCnpj || ""), contatos: contatosIA(L), origemIA: true }); }
      else await complementarOrgao(orgaoId, L);
      const licAnterior = ultima.criada?.licId ? store.find("licitacoes", ultima.criada.licId) : null;
      const licId = licAnterior ? licAnterior.id : newId();
      if (!licAnterior) await store.setItem("licitacoes", { id: licId, numero: v.numero.trim(), tipo: v.tipo, data: v.data || "", portalId: v.portalId || "", orgaoId, obs: `Criada pela análise de edital (IA). Validade: ${L.validadeProposta || "—"}. Entrega: ${L.entrega || "—"}${L.multiplosEnderecos ? " (múltiplos endereços)" : ""}. Amostra: ${L.exigeAmostra || "—"}. Garantia: ${L.garantiaContratual || "—"}.`, origemIA: true, analiseIA: { resumo: L, documentacaoEspecial: r.documentacaoEspecial || [], observacoes: r.observacoes || [], meta: r.meta || null, arquivos: r.arquivos || [] } });
      const itens = linhas.map(({ it, p }, i) => { const qtd = +v[`qtd_${i}`] || 0, preco = +v[`preco_${i}`] || 0; return { num: it.item, numPortal: it.numeroPortal || "", produtoId: p.id, nome: it.descricao || p.nome, produtoNome: p.nome, codigo: p.codigo, marca: p.marca || "", qtd, custo: p.custo || 0, preco, total: +(qtd * preco).toFixed(2), descricaoEdital: it.descricao, unidadeEdital: it.unidade || "", precoReferencia: it.precoReferencia ?? null }; });
      itens.sort((a, b) => { const n = (x) => { const m = String(x.num ?? "").match(/\d+(?:[.,]\d+)?/); return m ? parseFloat(m[0].replace(",", ".")) : Infinity; }; return n(a) - n(b); });
      const num = Math.max(0, ...store.get("propostas").map((x) => +x.num || 0)) + 1;
      await store.setItem("propostas", { id: newId(), num, licitacaoId: licId, status: "Em Andamento", itens, criadoEm: new Date().toISOString(), origemIA: true });
      ultima.criada = { num, numero: v.numero.trim(), licId }; await salvarAnalise(); closeModal(); mostrar(el);
      toast(licAnterior ? `Proposta #${num} gerada novamente na licitação ${licAnterior.numero} já existente.` : `Licitação ${v.numero.trim()} e proposta #${num} criadas (rascunho IA).`, "ok", 6000);
    },
  });
}


// Normaliza "093", "93.0", "Item 93", "LOTE 4 (Unitário)" → "93"/"4"
const numItem = (v) => { const t = String(v ?? "").trim(); const m = t.match(/\d+(?:[.,]\d+)?/); if (!m) return ""; return String(parseFloat(m[0].replace(",", "."))); };
// Na Effecti, quando o pregão é "por lote" com 1 item por lote, o número do item do edital vem na coluna Lote e Item = 1.
function colunaChave(ex, cItem, cLote) {
  if (cLote < 0) return cItem;
  const linhas = ex.rows.slice(1).filter((r) => r.some((v) => v !== "" && v != null));
  const itens = linhas.map((r) => numItem(r[cItem])).filter(Boolean), lotes = linhas.map((r) => numItem(r[cLote])).filter(Boolean);
  const repetidos = new Set(itens).size < itens.length, lotesUnicos = new Set(lotes).size === lotes.length;
  return (repetidos || (itens.length && itens.every((v) => v === "1"))) && lotesUnicos && lotes.length ? cLote : cItem;
}
function acharLinha(ex, cItem, cDesc, it, cLote = -1) {
  const alvo = numItem(it.item), alvoPortal = it.numeroPortal ? numItem(it.numeroPortal) : ""; const cKey = colunaChave(ex, cItem, cLote);
  const numLinha = (row) => numItem(row[cKey]) || (cDesc >= 0 && /^(lote|item)\s*\d+/i.test(String(row[cDesc] || "")) ? numItem(row[cDesc]) : "");
  let ri = alvoPortal ? ex.rows.findIndex((row, i) => i > 0 && numLinha(row) === alvoPortal) : -1; // numeração do portal (ex.: "BLL 3") tem prioridade
  if (ri < 0) ri = ex.rows.findIndex((row, i) => i > 0 && numLinha(row) === alvo);
  if (ri < 0 && cDesc >= 0) { // tenta pela descrição (início igual)
    const d = String(it.descricao || "").toUpperCase().replace(/\s+/g, " ").slice(0, 40);
    if (d.length > 10) ri = ex.rows.findIndex((row, i) => i > 0 && String(row[cDesc] || "").toUpperCase().replace(/\s+/g, " ").startsWith(d));
  }
  return ri;
}
const itensDaPlanilha = (ex, cItem, cLote = -1) => { const k = colunaChave(ex, cItem, cLote); return ex.rows.slice(1).map((r) => numItem(r[k])).filter(Boolean); };

// ---------- Planilha da Effecti: preenche Marca, Modelo e Valor Unitário nos itens casados ----------
async function preencherEffecti(file) {
  const r = ultima; if (!r) return; const L = r.resumo || {};
  let ex; try { ex = await abrirExcel(file); } catch (e) { return toast("Não consegui ler a planilha.", "erro"); }
  const cab = (ex.rows[0] || []).map((c) => String(c).toLowerCase());
  const col = (re) => cab.findIndex((c) => re.test(c));
  const cItem = col(/^(n[º°.]?\s*)?(do\s+)?item/), cDesc = col(/descri/), cLote = col(/^lote/), cMarca = col(/marca/), cModelo = col(/modelo/), cValor = col(/valor unit/), cQtd = col(/quantidade/), cTotal = col(/valor total/);
  if (cItem < 0 || cValor < 0) return toast("Esta não parece a planilha de importação da Effecti (precisa das colunas Item e Valor Unitário).", "erro", 7000);
  // preço por item: o da proposta criada, senão o preço inicial calculado
  const prop = r.criada ? store.get("propostas").find((p) => p.licitacaoId === r.criada.licId) : null;
  const X = XL(); let preenchidos = 0; const faltam = [];
  linhasCorr().forEach(({ it, p }) => {
    if (!p) { faltam.push(it.item); return; }
    const ri = acharLinha(ex, cItem, cDesc, it, cLote);
    if (ri < 0) { faltam.push(it.item); return; }
    const pi = prop?.itens?.find((x) => numItem(x.num) === numItem(it.item)); const preco = pi ? pi.preco : precoInicial(it, p, L).preco;
    const set = (c, v, t = "s") => { if (c < 0) return; const ref = X.utils.encode_cell({ r: ri, c }); ex.ws[ref] = { ...(ex.ws[ref] || {}), t, v, ...(t === "n" ? { z: "#,##0.00" } : {}) }; delete ex.ws[ref].w; };
    const marcaModelo = [p.marca, p.codigo || p.nome].filter(Boolean).join(" ").trim(); set(cMarca, marcaModelo); set(cModelo, marcaModelo); set(cValor, preco, "n");
    if (cTotal >= 0) { const q = +ex.rows[ri][cQtd] || pi?.qtd || it.quantidade || 0; const ref = X.utils.encode_cell({ r: ri, c: cTotal }); const cell = ex.ws[ref] || {}; if (!cell.f) set(cTotal, +(q * preco).toFixed(2), "n"); }
    preenchidos++;
  });
  if (!preenchidos) return toast(`Nenhum item da planilha coincide com os itens casados. Itens na planilha: ${itensDaPlanilha(ex, cItem, cLote).slice(0, 15).join(", ") || "nenhum"} · itens casados: ${linhasCorr().filter((x) => x.p).map((x) => x.it.item).join(", ")}.`, "erro", 12000);
  salvarWorkbook(ex.wb, `proposta_effecti_${(numeroCurto(L.numero) || "edital").replace(/[^\w]+/g, "_")}`);
  toast(`Planilha preenchida: ${preenchidos} item(ns)${faltam.length ? ` · sem produto ou não encontrados: ${faltam.join(", ")}` : ""}. Importe na Effecti.`, "ok", 8000);
}

// ---------- Planilha de disputa da Effecti: Valor limite = lance mínimo (piso com frete mínimo) ----------
async function preencherDisputa(file) {
  const r = ultima; if (!r) return; const L = r.resumo || {};
  let ex; try { ex = await abrirExcel(file); } catch (e) { return toast("Não consegui ler a planilha.", "erro"); }
  const cab = (ex.rows[0] || []).map((c) => String(c).toLowerCase());
  const col = (re) => cab.findIndex((c) => re.test(c));
  const cItem = col(/^(n[º°.]?\s*)?(do\s+)?item/), cDesc = col(/descri/), cLote = col(/^lote/), cLimite = col(/valor limite|lance m[ií]nimo|limite/);
  if (cItem < 0 || cLimite < 0) return toast("Esta não parece a planilha de disputa da Effecti (precisa das colunas Item e Valor limite).", "erro", 7000);
  const casados = linhasCorr().filter((x) => x.p);
  const totalPedido = casados.reduce((a, { it, p }) => a + pisoUF(p.custo) * (+it.quantidade || 0), 0); // estimativa do pedido (para avisar sobre o frete mínimo)
  const X = XL(); let n = 0; const faltam = [], acima = [];
  casados.forEach(({ it, p }) => {
    const ri = acharLinha(ex, cItem, cDesc, it, cLote);
    if (ri < 0) { faltam.push(it.item); return; }
    const lance = lanceDesempate(pisoUF(p.custo)); // piso da tabela (sem rateio de frete mínimo), fugindo de centavos "redondos" que empatam com o concorrente
    const ref = X.utils.encode_cell({ r: ri, c: cLimite }); const atual = +ex.rows[ri][cLimite] || 0;
    ex.ws[ref] = { ...(ex.ws[ref] || {}), t: "n", v: lance, z: "#,##0.00" }; delete ex.ws[ref].w;
    if (atual && lance > atual) acima.push(`${it.item} (piso ${fmt(lance)} > limite ${fmt(atual)})`);
    n++;
  });
  if (!n) return toast(`Nenhum item da planilha coincide com os itens casados. Itens na planilha: ${itensDaPlanilha(ex, cItem, cLote).slice(0, 15).join(", ") || "nenhum"} · itens casados: ${casados.map((x) => x.it.item).join(", ")}.`, "erro", 12000);
  salvarWorkbook(ex.wb, `disputa_effecti_${(numeroCurto(L.numero) || "edital").replace(/[^\w]+/g, "_")}`);
  const pedMin = pedidoMinimoSemAjuste(); const freteAviso = pedMin && totalPedido < pedMin ? ` · ATENÇÃO: pedido estimado de ${fmt(totalPedido)} fica abaixo de ${fmt(pedMin)} — no piso, o frete mínimo não fica coberto; avalie se vale disputar` : "";
  const encTxt = notaEncargo(ufUltima()) ? ` · piso ${notaEncargo(ufUltima())}` : "";
  toast(`Lance mínimo preenchido em ${n} item(ns)${encTxt}${faltam.length ? ` · não encontrados na planilha: ${faltam.join(", ")}` : ""}${acima.length ? ` · ATENÇÃO, piso acima do valor atual: ${acima.join("; ")}` : ""}${freteAviso}.`, acima.length || freteAviso ? "aviso" : "ok", 12000);
}

// ---------- Declarações exigidas no edital ----------
let gerandoDecl = false;
const FASE_DECL = { proposta: ["Proposta", "tag-blue"], habilitacao: ["Habilitação", "tag-teal"], contratacao: ["Contratação", "tag-purple"], outra: ["Outra", "tag-gray"] };
function abaDecl(r) {
  const ds = r.declaracoes;
  const cab = `<div class="card-head"><h2>Declarações exigidas no edital</h2><div style="display:flex;gap:8px;flex-wrap:wrap">${ds?.length ? `<button class="btn btn-ghost btn-sm" data-act="decl-pdf-todas">${icon("download")} PDF com todas</button>` : ""}<button class="btn ${ds ? "btn-ghost" : "btn-primary"} btn-sm" data-act="decl-gerar" ${gerandoDecl ? "disabled" : ""}>${icon(ds ? "refresh" : "bulb")} ${gerandoDecl ? "Lendo o edital…" : ds ? "Refazer com IA" : "Localizar e preencher com IA"}</button></div></div>`;
  if (!ds) return `<div class="card">${cab}<div class="card-body"><p class="muted" style="margin:0;font-size:13px">A IA relê os PDFs desta análise, localiza cada declaração que a licitante precisa apresentar (modelos em anexo e exigências no corpo do edital) e devolve o texto preenchido com os dados da RLUX. Só entram declarações com exigência escrita no edital — cada uma traz a cláusula e a página para conferência; as que o portal já coleta em campo próprio aparecem marcadas e ficam fora do PDF. Você confere, ajusta o que estiver marcado como pendente e gera os PDFs no papel timbrado, datados de "${esc(EMPRESA.cidade)}, dia de mês de ano".</p><p class="muted" style="margin:8px 0 0;font-size:12px">Custo estimado: semelhante ao da análise (lê o edital inteiro de novo).</p>${gerandoDecl ? `<p id="decl-prog" class="muted" style="font-size:13px;margin-top:10px">Lendo o edital…</p>` : ""}</div></div>`;
  const hoje = hojeIso();
  return `<div class="card">${cab}<div class="card-body">
    <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:12px"><label class="field" style="margin:0;max-width:180px"><span>Data das declarações</span><input type="date" id="decl-data" value="${r.declaracoesData || hoje}"></label><span class="muted" style="font-size:12px">${ds.length} declaração(ões)${r.declaracoesMeta?.arquivos?.length ? ` · lidas de: ${esc(r.declaracoesMeta.arquivos.join(", "))}${r.declaracoesMeta.paginasTotal ? ` (${r.declaracoesMeta.paginas}/${r.declaracoesMeta.paginasTotal} páginas)` : ""}` : ""}${r.declaracoesObs ? ` · ${esc(r.declaracoesObs)}` : ""}. Edite os textos à vontade — as alterações ficam salvas nesta análise.</span></div>
    ${ds.map((d, i) => `<div class="card" style="margin-bottom:12px;border:1px solid var(--border)"><div class="card-head" style="align-items:flex-start"><div><h2 style="font-size:14px">${i + 1}. ${esc(d.titulo)}</h2><div class="muted" style="font-size:11.5px;margin-top:2px">${esc(d.referencia || "")}${d.quemAssina === "contador" ? " · <strong>assinatura do contador</strong>" : ""}</div></div><div style="display:flex;gap:6px;align-items:center">${d.forma === "sistema" ? tag("Marcar no portal", "tag-gray") : ""}${tag(...(FASE_DECL[d.fase] || FASE_DECL.outra))}<button class="btn btn-ghost btn-sm" data-act="decl-pdf" data-i="${i}">${icon("download")} PDF</button><button class="icon-btn sm danger" data-act="decl-rm" data-i="${i}" title="Remover">${icon("trash")}</button></div></div>
      <div class="card-body">
        ${d.pendencias?.length ? `<div class="info-box" style="border-color:var(--amber);margin-bottom:8px"><div><div class="k">Pendências — confira antes de assinar</div>${d.pendencias.map((x) => esc(x)).join("<br>")}</div></div>` : ""}
        <label class="field" style="margin-bottom:6px"><span>Destinatário</span><textarea data-decl="destinatario" data-i="${i}" rows="2" style="font-size:13px;resize:vertical">${esc(d.destinatario || "")}</textarea></label>
        <label class="field" style="margin:0"><span>Texto</span><textarea data-decl="texto" data-i="${i}" rows="${Math.min(14, Math.max(5, Math.ceil((d.texto || "").length / 110)))}" style="font-size:13px;line-height:1.5;resize:vertical">${esc(d.texto || "")}</textarea></label>
      </div></div>`).join("")}
  </div></div>`;
}
// ---------- Habilitação: exigências do edital × documentos cadastrados ----------
let gerandoHab = false;
const TIPO_HAB = { juridica: "Jurídica", fiscal: "Fiscal / trabalhista", tecnica: "Técnica", economica: "Econ.-financeira", providencia: "Providência" };
const ST_HAB = { ok: ["Temos e vale", "var(--green)"], conferir: ["Temos · conferir condição", "var(--green)"], atencao: ["Temos, mas atenção", "var(--orange)"], falta: ["Não temos", "var(--red)"], providencia: ["Providência", "var(--muted)"], produto: ["No cadastro do produto", "var(--teal)"] };
function abaHab(r) {
  const xs = r.habilitacao; const R = r.resumo || {}; const dataSessao = isoOk(R.dataSessao) ? R.dataSessao.slice(0, 10) : "";
  const cab = `<div class="card-head"><h2>Exigências de habilitação × documentos cadastrados</h2><div style="display:flex;gap:8px;flex-wrap:wrap">${xs?.length ? `<button class="btn btn-ghost btn-sm" data-act="hab-reconferir" title="Refaz só o cruzamento com o cadastro (sem IA)">${icon("refresh")} Reconferir com o cadastro</button><button class="btn btn-ghost btn-sm" data-act="hab-kit" title="PDF único só com os documentos exigidos neste edital, na ordem do edital">${icon("print")} PDF único só com os exigidos</button>` : ""}<button class="btn ${xs ? "btn-ghost" : "btn-primary"} btn-sm" data-act="hab-gerar" ${gerandoHab ? "disabled" : ""}>${gerandoHab ? `<span class="spin"></span> Lendo o edital…` : xs ? `${icon("refresh")} Verificar de novo com a IA` : `${icon("bulb")} Verificar documentação com a IA`}</button></div></div>`;
  if (!xs) return `<div class="card">${cab}<div class="card-body"><p class="muted" style="margin:0;font-size:13px">Só quando você pedir: a IA relê as páginas de habilitação/qualificação dos PDFs desta análise, lista cada exigência (com item, página, prazo de emissão e condições) e o sistema cruza com os <a href="#documentos">Documentos de habilitação</a> cadastrados — mostrando o que temos e vale, o que precisa de atenção e o que falta. O resultado fica salvo na análise; reconferir com o cadastro depois não usa IA.${!store.get("documentos").length ? " <strong>Ainda não há documentos cadastrados</strong> — cadastre-os primeiro para o cruzamento funcionar." : ""}</p></div></div>`;
  if (!xs.length) return `<div class="card">${cab}<div class="card-body"><p style="margin:0;font-size:13px"><strong>A IA não localizou exigências de habilitação</strong> nos trechos lidos${r.habilitacaoMeta?.paginasEnviadas ? ` (${r.habilitacaoMeta.paginasEnviadas} de ${r.habilitacaoMeta.paginasTotal} páginas)` : ""}.${r.habilitacaoObs ? ` Observação da IA: ${esc(r.habilitacaoObs)}` : ""} Clique em "Verificar de novo com a IA" — a nova versão envia o edital inteiro quando o filtro de páginas não encontra a seção.</p></div></div>`;
  const linhas = cruzarHabilitacao(xs, store.get("documentos"), dataSessao); const rh = resumoHabilitacao(linhas);
  const dot = (cor) => `<span class="doc-dot" style="background:${cor};display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle"></span>`;
  const fundo = { atencao: "var(--orange-bg)", falta: "var(--red-bg)" };
  return `<div class="card">${cab}
    <div class="card-body" style="padding:10px 16px;display:flex;gap:18px;flex-wrap:wrap;font-size:12.5px;border-bottom:1px solid var(--line)">
      <span style="color:var(--green);font-weight:600">${dot("var(--green)")}${rh.ok + rh.conferir} temos e vale</span><span style="color:var(--orange);font-weight:600">${dot("var(--orange)")}${rh.atencao} temos, mas atenção</span><span style="color:var(--red);font-weight:600">${dot("var(--red)")}${rh.falta} não temos</span><span class="muted" style="font-weight:600">${dot("var(--line-2)")}${rh.providencia} providências (não são documento)</span>${rh.produto ? `<span style="color:var(--teal);font-weight:600">${dot("var(--teal)")}${rh.produto} do cadastro de produtos</span>` : ""}
      <span class="muted" style="margin-left:auto">${dataSessao ? `sessão ${fmtD(dataSessao)} · ` : "sem data da sessão · "}comparação feita hoje, ${fmtD(hojeIso())}${r.habilitacaoMeta?.paginasEnviadas ? ` · IA leu ${r.habilitacaoMeta.paginasEnviadas} de ${r.habilitacaoMeta.paginasTotal} páginas` : ""}</span></div>
    <div class="table-wrap"><table><thead><tr><th style="width:140px">Fase</th><th>Exigência do edital</th><th>Condição do edital</th><th>Documento cadastrado</th><th>Situação</th><th style="width:150px"></th></tr></thead><tbody>
      ${linhas.map((l, i) => { const [stTxt, cor] = ST_HAB[l.status]; const x = l.x; return `<tr style="${fundo[l.status] ? `background:${fundo[l.status]}` : ""}">
        <td><span class="tag tag-gray">${TIPO_HAB[x.tipo] || "Outra"}</span>${x.quando ? `<div class="muted" style="font-size:11px;margin-top:3px">${esc(x.quando)}</div>` : ""}</td>
        <td><strong>${esc(x.nome)}</strong><div class="muted" style="font-size:11px">${esc(x.referencia || "")}</div>${x.descricao && x.descricao !== x.nome ? `<div class="muted" style="font-size:11.5px;margin-top:2px">${esc(x.descricao.slice(0, 220))}</div>` : ""}</td>
        <td style="font-size:12.5px">${[x.prazoEmissaoDias ? `Emitido há no máximo <strong>${x.prazoEmissaoDias} dias</strong>` : "", x.condicao ? esc(x.condicao) : ""].filter(Boolean).join("<br>") || '<span class="muted">—</span>'}</td>
        <td style="font-size:12.5px">${l.docs.length ? l.docs.map((d) => `${esc(d.nome.split(" (")[0])} <span class="muted" style="font-size:11px">${d.semValidade ? "sem validade" : d.validade ? `validade ${fmtD(d.validade)}` : "sem data"}${d.anexo?.versao ? ` · v${d.anexo.versao}` : ""}</span>`).join("<br>") : `<span class="muted">${l.status === "providencia" ? "não é documento do cadastro" : l.status === "produto" ? "certificados e catálogos ficam na ficha de cada produto" : "nenhum documento corresponde"}</span>`}</td>
        <td><span style="color:${cor};font-weight:600;font-size:12px">${dot(l.status === "providencia" ? "var(--line-2)" : cor)}${stTxt}</span>${l.motivo ? `<div class="muted" style="font-size:11px;margin-top:2px">${esc(l.motivo)}</div>` : ""}</td>
        <td style="text-align:right;white-space:nowrap">${l.status === "falta" ? `<button class="btn btn-primary btn-sm" data-act="hab-cadastrar" data-i="${i}">Cadastrar</button>` : ""}${l.status === "atencao" && l.docs[0]?.site ? `<a class="btn btn-primary btn-sm" href="${esc(l.docs[0].site)}" target="_blank" rel="noopener">Renovar ↗</a>` : ""}${l.status === "atencao" && !l.docs[0]?.site ? `<a class="btn btn-ghost btn-sm" href="#documentos">Ver documento</a>` : ""}${l.status === "providencia" && /declara/i.test(x.nome + x.descricao) ? `<button class="btn btn-ghost btn-sm" data-act="aba" data-id="decl">Ver declarações</button>` : ""}${l.status === "produto" ? `<a class="btn btn-ghost btn-sm" href="#produtos">Ver produtos</a>` : ""}</td></tr>`; }).join("")}
    </tbody></table></div>
    ${r.habilitacaoObs ? `<div class="card-body" style="font-size:12.5px;border-top:1px solid var(--line)"><strong>Observações da IA:</strong> ${esc(r.habilitacaoObs)}</div>` : ""}</div>`;
}
function ligarHab(el) {
  const box = el.querySelector("#resultado"); if (!box || box._habLigado) return; box._habLigado = true;
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]"); if (!b) return; const act = b.dataset.act; const r = ultima; if (!r) return;
    if (act === "hab-gerar") {
      if (!r.arquivos?.length) return toast("Esta análise não tem os PDFs guardados — analise o edital novamente.", "erro", 7000);
      if (r.habilitacao && !await confirmar("Verificar de novo com a IA? A lista atual de exigências será substituída (gasta tokens).")) return;
      gerandoHab = true; mostrar(el);
      try {
        const Lr = r.resumo || {}; const certame = { "Órgão": limparNaoLoc(Lr.orgao), "Modalidade": modalidadeCurta(Lr.modalidade), "Número": numeroCurto(Lr.numero), "Município/UF": [Lr.municipio, Lr.estado].filter(Boolean).join("/"), "Objeto": limparNaoLoc(Lr.objeto), "Data da sessão": Lr.dataSessao || "" };
        const res = await extrairHabilitacao(r.arquivos, { certame, prompt: getPrompts().habilitacao, modelo });
        r.habilitacao = res.exigencias || []; r.habilitacaoObs = res.observacoes || ""; r.habilitacaoMeta = { ...(res.meta || {}), em: new Date().toISOString() }; registrarUso(r, "habilitacao", res.meta);
        await salvarAnalise(r); if (ultima !== r) { gerandoHab = false; toast("Checklist pronto na análise anterior (você trocou de análise enquanto a IA lia).", "aviso", 9000); return; }
        const rh = resumoHabilitacao(cruzarHabilitacao(r.habilitacao, store.get("documentos"), isoOk(Lr.dataSessao) ? Lr.dataSessao.slice(0, 10) : ""));
        toast(`${r.habilitacao.length} exigência(s) localizada(s) · ${rh.atendidas} de ${rh.docsN} atendidas${rh.falta ? ` · ${rh.falta} faltando` : ""}.`, rh.falta ? "aviso" : "ok", 8000);
      } catch (err) { toast(err.message || String(err), "erro", 9000); }
      gerandoHab = false; mostrar(el); return;
    }
    if (act === "hab-reconferir") { mostrar(el); toast("Cruzamento refeito com o cadastro atual."); return; }
    if (act === "hab-cadastrar") { const x = r.habilitacao[+b.dataset.i]; if (!x) return; abrirFormDocumento(null, { modelo: x.modelo && x.modelo !== "outro" ? x.modelo : "", nome: x.nome, categoria: categoriaDoTipo(x.tipo), obs: `Exigido no ${numeroCurto(r.resumo?.numero) || "edital"} — ${x.referencia || ""}${x.condicao ? ` · ${x.condicao}` : ""}` }); return; }
    if (act === "hab-kit") { const linhas = cruzarHabilitacao(r.habilitacao, store.get("documentos"), ""); const ids = []; linhas.forEach((l) => l.docs.forEach((d) => { if (d.anexo?.url && !ids.includes(d.id)) ids.push(d.id); })); if (!ids.length) return toast("Nenhum documento exigido tem anexo cadastrado.", "aviso");
      const { gerarKitIds } = await import("./documentos.js?v=20261208-190842"); gerarKitIds("pdf", ids, `kit do ${numeroCurto(r.resumo?.numero) || "edital"}`); return; }
  });
}
// ---------- Recurso: auditoria dos documentos do concorrente + peças ----------
let gerandoRec = false, enviandoRec = false;
const REC_STATUS = [["preparo", "Em preparo"], ["intencao", "Intenção registrada"], ["protocolado", "Recurso protocolado"], ["contrarrazoes", "Contrarrazões protocoladas"], ["provido", "Provido"], ["negado", "Negado"], ["nao_recorrer", "Decidido não recorrer"]];
const AREA_REC = { proposta: "Proposta", especificacao: "Especificação", habilitacao: "Habilitação", declaracoes: "Declarações", providencia: "Providência" };
const SOLIDEZ = { insanavel: ["Vício insanável", "var(--red)"], formal: ["Falha formal (diligência)", "var(--orange)"], duvida: ["Dúvida", "var(--muted)"], ok: ["", "var(--green)"] };
function abaRec(r) {
  const R = r.recurso || {}; const arqs = R.arquivos || []; const pode = podeEditar();
  const form = `<div class="card" style="margin-bottom:14px"><div class="card-head"><h2>Concorrente e documentos</h2><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <select class="input input-sm" data-rec="status" title="Situação do recurso">${REC_STATUS.map(([k, n]) => `<option value="${k}" ${(R.status || "preparo") === k ? "selected" : ""}>${n}</option>`).join("")}</select>
      <button class="btn ${R.pontos ? "btn-ghost" : "btn-primary"} btn-sm" data-act="rec-auditar" ${gerandoRec || !arqs.length ? "disabled" : ""} title="${arqs.length ? "Lê os documentos do concorrente e compara com o edital (gasta tokens)" : "Anexe os documentos do concorrente primeiro"}">${gerandoRec ? `<span class="spin"></span> Auditando…` : R.pontos ? `${icon("refresh")} Auditar de novo com a IA` : `${icon("bulb")} Auditar com a IA`}</button></div></div>
    <div class="card-body">
      <div class="form-row" style="display:grid;grid-template-columns:140px 1fr 160px 1fr;gap:10px">
        <label class="field"><span>Nosso papel</span><select data-rec="papel"><option value="recorrente" ${(R.papel || "recorrente") === "recorrente" ? "selected" : ""}>Recorrente (vamos recorrer)</option><option value="recorrida" ${R.papel === "recorrida" ? "selected" : ""}>Recorrida (vão recorrer de nós)</option></select></label>
        <label class="field"><span>Concorrente</span><input data-rec="concorrente" value="${esc(R.concorrente || "")}" placeholder="razão social"></label>
        <label class="field"><span>CNPJ</span><input data-rec="cnpj" value="${esc(R.cnpj || "")}"></label>
        <label class="field"><span>Itens / lotes em disputa</span><input data-rec="itens" value="${esc(R.itens || "")}" placeholder="ex.: 3, 7 e 12 (ou lote 2)"></label>
      </div>
      <div class="form-row" style="display:grid;grid-template-columns:200px 160px 1fr;gap:10px;margin-top:10px">
        <label class="field"><span>Prazo da intenção de recurso</span><input type="datetime-local" data-rec="prazoIntencao" value="${esc(R.prazoIntencao || "")}"></label>
        <label class="field"><span>Prazo das razões</span><input type="date" data-rec="prazoRazoes" value="${esc(R.prazoRazoes || "")}"></label>
        <label class="field"><span>Observações</span><input data-rec="obs" value="${esc(R.obs || "")}" placeholder="o que o portal mostrou, decisão do pregoeiro…"></label>
      </div>
      <div class="field" style="margin-top:10px"><span>Documentos do concorrente (proposta readequada, habilitação, catálogos — PDF, até 6)</span>
        <div class="doc-lista-rec">${arqs.map((a, i) => `<span class="tag tag-gray" style="margin:2px 4px 2px 0"><a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.nome)}</a>${pode ? ` <button type="button" class="icon-btn sm" data-act="rec-rm" data-i="${i}" title="Remover" style="width:18px;height:18px">×</button>` : ""}</span>`).join("") || '<span class="muted" style="font-size:12.5px">nenhum anexado</span>'}</div>
        ${pode ? `<label class="dropzone" style="margin-top:6px;padding:10px"><input type="file" id="rec-files" hidden multiple accept=".pdf"><span>${enviandoRec ? '<span class="spin"></span> Enviando…' : "Clique para anexar os PDFs do concorrente"}</span></label>` : ""}</div>
      <p class="muted" style="font-size:12px;margin:10px 0 0">A IA aponta indícios com cláusula/página; a decisão de recorrer e a revisão final das peças são da RLUX (e de advogado quando o valor justificar). Documentos escaneados passam por leitura de imagem, mais cara e menos precisa.</p>
    </div></div>`;
  if (!R.pontos) return form + `<div class="card"><div class="card-body"><p class="muted" style="margin:0;font-size:13px">Anexe os documentos e clique em <strong>Auditar com a IA</strong>: ela compara proposta e habilitação do concorrente com o edital (especificações dos itens, checklist de habilitação, declarações), classifica cada falha (vício insanável × falha formal sanável por diligência) e redige a intenção de recurso e as razões — ou as contrarrazões, se o papel for "recorrida".</p></div></div>`;
  const pts = R.pontos; const falhas = pts.filter((p) => p.resultado === "nao_atendeu"); const ins = falhas.filter((p) => p.solidez === "insanavel").length; const form_ = falhas.filter((p) => p.solidez === "formal").length; const duv = pts.filter((p) => p.resultado === "duvida").length;
  const rec = { recorrer: ["Recomendação: recorrer", "tag-red"], pedir_diligencia: ["Recomendação: pedir diligência", "tag-amber"], nao_recorrer: ["Recomendação: não recorrer", "tag-green"] }[R.recomendacao] || ["", "tag-gray"];
  const corRes = { atendeu: "var(--green)", nao_atendeu: "var(--red)", duvida: "var(--orange)" }; const txtRes = { atendeu: "Atendeu", nao_atendeu: "Não atendeu", duvida: "Dúvida" };
  const peca = R.papel === "recorrida";
  return form + `
    <div class="card" style="margin-bottom:14px"><div class="card-head"><h2>Auditoria — ${esc(R.concorrente || "concorrente")}</h2>${rec[0] ? tag(rec[0], rec[1]) : ""}</div>
      <div class="card-body" style="font-size:13px"><p style="margin:0 0 8px">${esc(R.resumo || "")}</p>
        <div style="display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;font-weight:600"><span style="color:var(--red)">● ${ins} vício(s) insanável(is)</span><span style="color:var(--orange)">● ${form_} falha(s) formal(is)</span><span class="muted">● ${duv} dúvida(s)</span><span style="color:var(--green)">● ${pts.filter((p) => p.resultado === "atendeu").length} atendido(s)</span><span class="muted" style="margin-left:auto;font-weight:400">${R.meta?.pagsConc ? `IA leu ${R.meta.pagsConc} página(s) do concorrente e ${R.meta.pagsEdital} do edital` : ""}</span></div>
        ${R.documentosFaltantes?.length ? `<div class="info-box" style="margin-top:10px;border-color:var(--amber)"><div><div class="k">Documentos que fariam diferença e não foram enviados</div>${R.documentosFaltantes.map((d) => esc(d)).join(" · ")}</div></div>` : ""}</div>
      <div class="table-wrap"><table><thead><tr><th style="width:110px">Área</th><th>Exigência do edital</th><th>Evidência no documento do concorrente</th><th>Resultado</th><th>Fundamento</th></tr></thead><tbody>
        ${pts.map((p) => { const [sTxt, sCor] = SOLIDEZ[p.solidez] || SOLIDEZ.duvida; return `<tr style="${p.resultado === "nao_atendeu" && p.solidez === "insanavel" ? "background:var(--red-bg)" : p.resultado === "nao_atendeu" ? "background:var(--orange-bg)" : ""}">
          <td><span class="tag tag-gray">${AREA_REC[p.area] || p.area}</span>${p.item ? `<div class="muted" style="font-size:11px;margin-top:3px">item ${esc(p.item)}</div>` : ""}</td>
          <td><strong>${esc(p.exigencia)}</strong><div class="muted" style="font-size:11px">${esc(p.referenciaEdital || "")}</div></td>
          <td style="font-size:12.5px">${esc(p.evidencia || "—")}</td>
          <td><span style="color:${corRes[p.resultado]};font-weight:600;font-size:12px">${txtRes[p.resultado]}</span>${p.resultado !== "atendeu" && sTxt ? `<div style="font-size:11px;color:${sCor}">${sTxt}</div>` : ""}</td>
          <td style="font-size:12px">${esc(p.fundamento || "")}</td></tr>`; }).join("")}
      </tbody></table></div></div>
    <div class="grid grid-2">
      <div class="card"><div class="card-head"><h2>${peca ? "Manifestação contrária à intenção" : "Intenção de recurso"} <span class="muted" style="font-weight:400;font-size:12px">· para colar no portal</span></h2><button class="btn btn-ghost btn-sm" data-act="rec-copiar" data-campo="intencao">${icon("copy")} Copiar</button></div><div class="card-body"><textarea data-rec-txt="intencao" rows="8" style="width:100%;font-size:13px;line-height:1.5;resize:vertical">${esc(R.intencao || "")}</textarea>${R.prazoIntencao ? `<div class="muted" style="font-size:12px;margin-top:6px">prazo: ${esc(R.prazoIntencao.replace("T", " "))}</div>` : ""}</div></div>
      <div class="card"><div class="card-head"><h2>${peca ? "Contrarrazões" : "Razões de recurso"}</h2><div style="display:flex;gap:8px"><button class="btn btn-ghost btn-sm" data-act="rec-copiar" data-campo="razoes">${icon("copy")} Copiar</button><button class="btn btn-primary btn-sm" data-act="rec-pdf">${icon("download")} PDF no timbrado</button></div></div><div class="card-body"><textarea data-rec-txt="razoes" rows="22" style="width:100%;font-size:13px;line-height:1.5;resize:vertical">${esc(R.razoes || "")}</textarea>${R.prazoRazoes ? `<div class="muted" style="font-size:12px;margin-top:6px">prazo: ${fmtD(R.prazoRazoes)}</div>` : ""}</div></div>
    </div>`;
}
function ligarRec(el) {
  const box = el.querySelector("#resultado"); if (!box || box._recLigado) return; box._recLigado = true;
  let t = null; const salvarDepois = () => { clearTimeout(t); t = setTimeout(() => salvarAnalise(), 800); };
  const R = () => (ultima.recurso ||= {});
  box.addEventListener("input", (e) => { const i = e.target.closest("[data-rec],[data-rec-txt]"); if (!i || !ultima) return; const k = i.dataset.rec || i.dataset.recTxt; R()[k] = i.value; salvarDepois(); });
  box.addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-rec]"); if (sel && ultima) { R()[sel.dataset.rec] = sel.value; salvarDepois(); }
    if (e.target.id === "rec-files" && ultima) { const files = [...e.target.files].slice(0, 6); if (!files.length) return; if (((R().arquivos || []).length + files.length) > 6) return toast("No máximo 6 PDFs do concorrente.", "aviso");
      if (!ultima.id) await salvarAnalise(ultima); enviandoRec = true; mostrar(el);
      try { const novos = await enviarDocsConcorrente(ultima.id, files); R().arquivos = [...(R().arquivos || []), ...novos]; await salvarAnalise(ultima); toast(`${novos.length} arquivo(s) anexado(s).`); } catch (err) { toast(err.message || String(err), "erro", 8000); }
      enviandoRec = false; mostrar(el); }
  });
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]"); if (!b) return; const act = b.dataset.act; const r = ultima; if (!r) return;
    if (act === "rec-rm") { R().arquivos.splice(+b.dataset.i, 1); await salvarAnalise(r); mostrar(el); return; }
    if (act === "rec-copiar") { const txt = box.querySelector(`[data-rec-txt="${b.dataset.campo}"]`)?.value || ""; await copiarTexto(txt); toast("Texto copiado."); return; }
    if (act === "rec-pdf") { const peca = R().papel === "recorrida"; const txt = box.querySelector('[data-rec-txt="razoes"]')?.value || R().razoes || ""; if (!txt.trim()) return toast("Não há texto para o PDF.", "aviso");
      const doc = await gerarPdfDeclaracoes([{ titulo: peca ? "Contrarrazões de recurso" : "Razões de recurso administrativo", destinatario: "", texto: txt }], { data: new Date() }); doc.save(`${peca ? "contrarrazoes" : "razoes_recurso"}_${(numeroCurto(r.resumo?.numero) || "edital").replace(/[^\w]+/g, "_")}.pdf`); return; }
    if (act === "rec-auditar") {
      if (!(R().arquivos || []).length) return toast("Anexe os documentos do concorrente.", "aviso");
      if (R().pontos && !await confirmar("Auditar de novo com a IA? A auditoria e as peças atuais serão substituídas (gasta tokens).")) return;
      gerandoRec = true; mostrar(el);
      try {
        const Lr = r.resumo || {}; const certame = { "Órgão": limparNaoLoc(Lr.orgao), "UASG": limparNaoLoc(Lr.uasg), "Modalidade": modalidadeCurta(Lr.modalidade), "Número": numeroCurto(Lr.numero), "Município/UF": [Lr.municipio, Lr.estado].filter(Boolean).join("/"), "Objeto": limparNaoLoc(Lr.objeto), "Data da sessão": Lr.dataSessao || "", "Critério de julgamento": Lr.criterioJulgamento || "", "Pregoeiro/agente": (Lr.contatos || []).map((c) => `${c.nome || ""} ${c.cargo ? `(${c.cargo})` : ""}`).join("; ") };
        const alvo = String(R().itens || "").toLowerCase(); const nums = alvo.match(/\d+/g) || [];
        const itens = (r.itens || []).filter((it) => !nums.length || nums.includes(String(it.item).replace(/\D/g, "")) || (it.lote && nums.includes(String(it.lote)))).slice(0, 40).map((it) => ({ item: it.item, lote: it.lote || "", descricao: it.descricao, qtd: it.qtd, unidade: it.unidade, referencia: it.referencia || "" }));
        const contexto = { papel: R().papel || "recorrente", certame, concorrente: { "Razão social": R().concorrente || "", CNPJ: R().cnpj || "", "Itens/lotes": R().itens || "", "Observações": R().obs || "" }, itens, habilitacao: (r.habilitacao || []).map((x) => ({ tipo: x.tipo, nome: x.nome, condicao: x.condicao, prazoEmissaoDias: x.prazoEmissaoDias, referencia: x.referencia })), declaracoes: (r.declaracoes || []).map((d) => d.titulo) };
        const res = await auditarConcorrente({ arquivosEdital: (r.arquivos || []).map((a) => ({ path: a.path, nome: a.nome })), arquivosConcorrente: R().arquivos.map((a) => ({ path: a.path, nome: a.nome })), contexto, prompt: getPrompts().recurso, modelo });
        Object.assign(R(), { pontos: res.pontos || [], resumo: res.resumo || "", recomendacao: res.recomendacao || "", intencao: res.intencao || "", razoes: res.razoes || "", documentosFaltantes: res.documentosFaltantes || [], meta: { ...(res.meta || {}), em: new Date().toISOString() } }); registrarUso(r, "recurso", res.meta);
        await salvarAnalise(r); if (ultima !== r) { gerandoRec = false; toast("Auditoria pronta na análise anterior.", "aviso", 8000); return; }
        const ins = (res.pontos || []).filter((p) => p.resultado === "nao_atendeu" && p.solidez === "insanavel").length;
        toast(`${(res.pontos || []).length} ponto(s) auditado(s) · ${ins} vício(s) insanável(is)${res.meta?.stopReason === "max_tokens" ? " — resposta truncada, confira as peças" : ""}.`, ins ? "aviso" : "ok", 8000);
      } catch (err) { toast(err.message || String(err), "erro", 9000); }
      gerandoRec = false; mostrar(el); return;
    }
  });
}
function ligarDecl(el) {
  const box = el.querySelector("#resultado"); if (!box || box._declLigado) return; box._declLigado = true;
  let t = null; const salvarDepois = () => { clearTimeout(t); t = setTimeout(() => salvarAnalise(), 800); };
  box.addEventListener("input", (e) => { const i = e.target.closest("[data-decl]"); if (!i || !ultima?.declaracoes?.[+i.dataset.i]) return; ultima.declaracoes[+i.dataset.i][i.dataset.decl] = i.value; salvarDepois(); });
  box.addEventListener("change", (e) => { if (e.target.id === "decl-data") { ultima.declaracoesData = e.target.value; salvarDepois(); } });
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]"); if (!b) return; const act = b.dataset.act; const r = ultima; if (!r) return;
    if (act === "decl-gerar") {
      if (!r.arquivos?.length) return toast("Esta análise não tem os PDFs guardados — analise o edital novamente para usar as declarações.", "erro", 7000);
      if (r.declaracoes && !await confirmar("Refazer as declarações com a IA? Os textos editados serão substituídos.")) return;
      gerandoDecl = true; mostrar(el);
      try {
        const empresa = { "Razão social": EMPRESA.nome, CNPJ: EMPRESA.cnpj, "Inscrição Estadual": EMPRESA.ie, "Endereço completo": EMPRESA.endereco, Telefone: EMPRESA.tel, "E-mail": EMPRESA.emailLicitacoes, "Representante legal": EMPRESA.representanteCompleto, "Cargo do representante": EMPRESA.cargoRepresentante, "RG do representante": EMPRESA.rg, "CPF do representante": EMPRESA.cpf, "Enquadramento": "Empresa de Pequeno Porte (EPP), optante pelo Simples Nacional", "Cidade para data": EMPRESA.cidade, ...dadosBalancoIA() };
        const Lr = r.resumo || {}; const certame = { "Órgão": limparNaoLoc(Lr.orgao), "UASG": limparNaoLoc(Lr.uasg), "Modalidade": modalidadeCurta(Lr.modalidade), "Número": numeroCurto(Lr.numero), "Município/UF": [Lr.municipio, Lr.estado].filter(Boolean).join("/"), "Objeto": limparNaoLoc(Lr.objeto), "Data da sessão": Lr.dataSessao ? fmtD(Lr.dataSessao) : "" };
        const res = await extrairDeclaracoes(r.arquivos, { empresa, certame, prompt: getPrompts().declaracoes, modelo });
        r.declaracoes = res.declaracoes || []; r.declaracoesObs = res.observacoes || ""; r.declaracoesMeta = { ...(res.meta || {}), arquivos: (r.arquivos || []).map((a) => a.nome), pasta: (r.arquivos?.[0]?.path || "").split("/")[2] || "" }; registrarUso(r, "declaracoes", res.meta); r.declaracoesData = hojeIso();
        await salvarAnalise(r); if (ultima !== r) { gerandoDecl = false; toast("Declarações prontas na análise anterior (você trocou de análise enquanto a IA lia). Abra-a no histórico.", "aviso", 9000); return; }
        toast(`${r.declaracoes.length} declaração(ões) localizada(s)${res.meta?.stopReason === "max_tokens" ? " — resposta truncada, confira" : ""}.`, "ok", 6000);
      } catch (err) { toast(err.message || String(err), "erro", 9000); }
      gerandoDecl = false; mostrar(el); return;
    }
    const data = new Date((el.querySelector("#decl-data")?.value || hojeIso()) + "T12:00:00");
    const nomeBase = (numeroCurto(r.resumo?.numero) || "edital").replace(/[^\w]+/g, "_");
    if (act === "decl-pdf") { const d = r.declaracoes[+b.dataset.i]; const doc = await gerarPdfDeclaracoes([d], { data }); doc.save(`${nomeArquivoDecl(d.titulo)}_${nomeBase}.pdf`); return; }
    if (act === "decl-pdf-todas") { let docs = r.declaracoes.filter((d) => d.forma !== "sistema"); let incluiuPortal = false;
      if (!docs.length) { if (!await confirmar(`As ${r.declaracoes.length} declaração(ões) deste edital são marcadas em campo próprio do portal — não há documento a assinar. Gerar o PDF mesmo assim, com o texto delas, para conferência ou caso o pregoeiro peça?`, { ok: "Gerar PDF mesmo assim" })) return; docs = r.declaracoes.slice(); incluiuPortal = true; }
      const doc = await gerarPdfDeclaracoes(docs, { data }); doc.save(`declaracoes_${nomeBase}.pdf`); toast(incluiuPortal ? `PDF com ${docs.length} declaração(ões) do portal (só para conferência).` : `PDF com ${docs.length} declaração(ões)${docs.length < r.declaracoes.length ? ` — ${r.declaracoes.length - docs.length} marcada(s) no portal ficaram de fora` : ""}.`, "ok", 6000); return; }
    if (act === "decl-rm") { if (!await confirmar("Remover esta declaração da lista?")) return; r.declaracoes.splice(+b.dataset.i, 1); await salvarAnalise(); mostrar(el); }
  });
}

// Painel de andamento durante a análise: etapa atual, cronômetro e o que a IA está fazendo
// (a função roda de uma vez só no servidor, então as sub-etapas da leitura são estimadas pelo tempo).
function iniciarAndamento(box, btn) {
  const t0 = Date.now(); const textoBtn = btn.innerHTML; let etapa = ""; let lendo = false;
  btn.innerHTML = `<span class="spin"></span> Analisando…`;
  const SUB = [[0, "Lendo o edital e os anexos"], [35, "Identificando modalidade, órgão, datas e portal"], [70, "Extraindo a planilha de itens"], [110, "Levantando exigências, documentos e declarações"], [160, "Organizando o resumo"], [240, "Quase lá — editais grandes demoram um pouco mais"]];
  const mmss = (s) => `${String(Math.floor(s / 60)).padStart(1, "0")}:${String(s % 60).padStart(2, "0")}`;
  const desenhar = () => {
    const seg = Math.floor((Date.now() - t0) / 1000);
    const sub = lendo ? SUB.filter(([t]) => seg >= t).pop()[1] : etapa;
    box.innerHTML = `<div class="andamento-top"><span class="spin"></span><strong>${esc(lendo ? "Analisando o edital com a IA" : etapa)}</strong><span class="muted">${mmss(seg)}</span></div>
      <div class="andamento-sub">${esc(lendo ? sub + "…" : "")}</div>
      <div class="andamento-bar"><i style="width:${Math.min(96, 8 + seg / 2.2)}%"></i></div>
      <div class="muted" style="font-size:12px">Costuma levar de 1 a 3 minutos. Mantenha esta tela aberta — você será avisado quando terminar.</div>`;
  };
  box.hidden = false; desenhar(); const timer = setInterval(desenhar, 1000);
  return {
    etapa(t) { etapa = t; lendo = /Lendo o edital/i.test(t); desenhar(); },
    fim() { clearInterval(timer); box.hidden = true; box.innerHTML = ""; btn.innerHTML = textoBtn; },
  };
}

// data de sessão no formato AAAA-MM-DD? (a IA às vezes devolve texto, ex.: "Fase de lances")
const isoOk = (d) => /^\d{4}-\d{2}-\d{2}/.test(String(d || ""));

// Portal cadastrado de uma análise: o escolhido na tela ou, se não houver, o reconhecido no texto do edital
function portalIdDe(L) {
  if (L.portalId) return L.portalId;
  const t = normTxt(portalDe(L)); if (!t) return "";
  return store.get("portais").find((pt) => t.includes(normTxt(pt.sigla)) || (pt.nome && normTxt(pt.nome).includes(t)))?.id || "";
}

// A IA às vezes devolve o item como "03 (BLL 3)" / "12 (Item 12 no portal)": separa o número do edital do número no portal.
export function separarNumeroPortal(r) {
  (r?.itens || []).forEach((it) => {
    const m = /^\s*([\w.\-\/]+)\s*\(\s*([^)]*?\d[^)]*?)\s*\)\s*$/.exec(String(it.item || ""));
    if (!m) return; it.item = m[1]; const np = m[2].replace(/^(item|lote|n[º°.]?)\s*/i, "").trim();
    if (np && numItem(np) !== numItem(it.item)) it.numeroPortal = np; else if (np) it.numeroPortal = np; // guarda mesmo igual: é a numeração do portal
  });
  (r?.correspondencia || []).forEach((c) => { const m = /^\s*([\w.\-\/]+)\s*\(/.exec(String(c.item || "")); if (m) c.item = m[1]; });
  return r;
}

// Edita órgão / município / UF gravados na análise (a IA às vezes traz nomes longos ou errados)
function editarOrgaoAnalise(id, el) {
  const a = store.find("analises", id); if (!a) return; const L = a.resumo || {};
  const lic = a.criada?.licId ? store.find("licitacoes", a.criada.licId) : null;
  const tipoIni = TIPOS.find((t) => normTxt(t) === normTxt(modalidadeCurta(L.modalidade))) || "";
  formModal({
    titulo: `Dados da análise — ${modalidadeCurta(L.modalidade)} ${numeroCurto(L.numero) || ""}`, largura: "lg",
    corpo: `<div class="form-section">Licitação</div>
      ${linha(campo("Modalidade", select("modalidade", [["", "—"], ...TIPOS.map((t) => [t, t])], tipoIni)), campo("Número", inputTxt("numero", numeroCurto(L.numero) || "")), campo("Data da sessão", inputData("dataSessao", isoOk(L.dataSessao) ? L.dataSessao.slice(0, 10) : "")), campo("Hora", inputTxt("horaSessao", L.horaSessao || "")))}
      <div class="form-section">Órgão</div>
      ${campo("Órgão", inputTxt("orgao", L.orgao || "", "required"))}
      ${linha(campo("Município", inputTxt("municipio", L.municipio || "")), campo("UF", select("estado", [["", "—"], ...UFS.map((u) => [u, u])], L.estado || "")), campo("UASG / código", inputTxt("uasg", L.uasg || "")))}
      ${lic ? `<label class="switch" style="margin-top:8px"><input type="checkbox" name="propagar" checked> Atualizar também a licitação já criada (${esc(lic.numero || "")}) com modalidade, número e data</label>` : ""}
      <p class="muted" style="font-size:12px;margin:6px 0 0">Altera esta análise${lic ? " e, se marcado, a licitação criada a partir dela" : ""}. A UF define o encargo estadual no piso. O cadastro do órgão em Órgãos não muda.</p>`,
    async onSalvar(form) {
      const v = lerForm(form); if (!v.orgao.trim()) throw new Error("Informe o órgão."); if (!v.numero.trim()) throw new Error("Informe o número da licitação.");
      const resumo = { ...L, modalidade: v.modalidade || L.modalidade, numero: v.numero.trim(), dataSessao: v.dataSessao || L.dataSessao || "", horaSessao: (v.horaSessao || "").trim(), orgao: v.orgao.trim(), municipio: v.municipio.trim(), estado: v.estado, uasg: v.uasg.trim() };
      await store.setItem("analises", { ...a, resumo }); if (ultima?.id === a.id) ultima.resumo = resumo;
      if (lic && v.propagar) await store.setItem("licitacoes", { ...lic, numero: v.numero.trim(), tipo: v.modalidade || lic.tipo, data: v.dataSessao || lic.data });
      closeModal(); toast(`Análise atualizada${lic && v.propagar ? " · licitação também" : ""}.`); mostrar(el);
    },
  });
}

// Abre a análise ligada a uma proposta (pela licitação criada) direto na aba pedida. Retorna false se não houver análise.
export function abrirAnaliseDaProposta(prop, abaInicial = "decl") {
  const a = store.get("analises").find((x) => x.criada?.licId && x.criada.licId === prop?.licitacaoId) || store.get("analises").find((x) => x.criada?.num && String(x.criada.num) === String(prop?.num));
  if (!a) return false;
  ultima = JSON.parse(JSON.stringify(a)); aba = abaInicial; arquivos = [];
  if (location.hash !== "#edital") location.hash = "#edital"; else { const el = document.querySelector("#view"); if (el) mostrar(el); }
  return true;
}
export const analiseDaProposta = (prop) => store.get("analises").find((x) => x.criada?.licId && x.criada.licId === prop?.licitacaoId) || null;
