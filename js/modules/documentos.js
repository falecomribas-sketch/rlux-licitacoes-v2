// Documentos de habilitação: cadastro, anexos com versões, alertas de vencimento, download individual e kit (ZIP / PDF único).
import { store, newId } from "../core/store.js?v=20261206-140630";
import { formModal, lerForm, campo, inputTxt, inputData, inputNum, textarea, select, linha, exportarExcelFormatado } from "../core/forms.js?v=20261206-140630";
import { toast, confirmar, closeModal, openModal, icon, tag, vazio } from "../core/ui.js?v=20261206-140630";
import { esc, h, raw, fmtD, hojeIso, contem } from "../core/utils.js?v=20261206-140630";
import { podeEditar, isAdmin } from "../core/auth.js?v=20261206-140630";
import { app, storage } from "../core/firebase.js?v=20261206-140630";
import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js";
const functions = getFunctions(app, "southamerica-east1");
import { CATEGORIAS, catNome, MODELOS, modeloPorId, calcularValidade, situacao, resumoDocs } from "../core/documentos.js?v=20261206-140630";
import { LIMITE_ANEXO } from "../core/files.js?v=20261206-140630";

let unsub = null;
const filtro = { sit: "todos", cat: "", q: "" };
const fmtKB = (n) => (!n ? "" : n >= 1048576 ? `${(n / 1048576).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const tipoCurto = (t, nome = "") => (/pdf/i.test(t) || /\.pdf$/i.test(nome) ? "PDF" : /image\/(jpe?g)/i.test(t) || /\.jpe?g$/i.test(nome) ? "JPG" : /png/i.test(t) || /\.png$/i.test(nome) ? "PNG" : /word|docx?/i.test(t) || /\.docx?$/i.test(nome) ? "DOCX" : "Arquivo");
const dominio = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u || ""; } };
const ordenados = (docs) => docs.slice().sort((a, b) => (a.ordem ?? 1e9) - (b.ordem ?? 1e9) || CATEGORIAS.findIndex(([c]) => c === a.categoria) - CATEGORIAS.findIndex(([c]) => c === b.categoria) || (a.nome || "").localeCompare(b.nome || ""));

export default {
  id: "documentos", titulo: "Documentos de habilitação", grupo: "Cadastros", icone: "clipboard",

  render(el) {
    el.innerHTML = `
      <div class="page-head"><h2>Documentos de habilitação</h2>
        <div class="actions">
          <button class="btn btn-ghost" data-act="excel" title="Lista com situação e validades">${icon("download")} Excel</button>
          <button class="btn btn-ghost" data-act="kit" data-formato="zip" title="Todos os anexos num arquivo .zip">${icon("download")} Baixar ZIP</button>
          <button class="btn btn-ghost" data-act="kit" data-formato="pdf" title="Um único PDF com capa, índice e todos os documentos">${icon("print")} PDF único (kit)</button>
          ${podeEditar() ? `<button class="btn btn-primary" data-act="novo">${icon("plus")} Documento</button>` : ""}
        </div></div>
      <div class="grid grid-4" id="doc-kpis" style="margin-bottom:14px"></div>
      <div class="card">
        <div class="chip-filters" id="doc-filtros"></div>
        <div class="doc-toolbar"><div class="search"><span class="search-ic">${icon("search")}</span><input type="search" id="doc-q" placeholder="Buscar por nome, emissor, número…"></div><span class="muted" style="font-size:12px" id="doc-ordem-dica">${podeEditar() ? "⇅ arraste pela alça para definir a ordem do kit" : ""}</span></div>
        <div class="table-wrap" id="doc-tbl"></div>
      </div>`;

    const desenhar = () => {
      if (!document.getElementById("doc-tbl")) return;
      const hoje = hojeIso(); const docs = ordenados(store.get("documentos"));
      const r = resumoDocs(docs, hoje);
      // próxima sessão com documento em risco
      const lics = store.get("licitacoes").filter((l) => l.data && l.data >= hoje).sort((a, b) => a.data.localeCompare(b.data));
      const prox = lics[0]; let proxTxt = "";
      if (prox) { const prob = docs.filter((d) => d.anexo?.url && !d.semValidade && d.validade && d.validade < prox.data); proxTxt = `${esc(prox.numero || "")}${prob.length ? ` — <span style="color:var(--red)">${prob.length === 1 ? esc(prob[0].nome.split(" (")[0].slice(0, 40)) + " vence antes" : prob.length + " documentos vencem antes"}</span>` : " — kit ok para a data"}`; }
      el.querySelector("#doc-kpis").innerHTML = `
        <div class="kpi accent"><div class="kpi-label">Kit de habilitação</div><div class="kpi-value" style="color:${r.completo ? "var(--green)" : docs.length ? "var(--red)" : "var(--muted)"}">${docs.length ? (r.completo ? "Completo" : "Incompleto") : "—"}</div><div class="kpi-note">${docs.length ? [r.vencidos.length ? `${r.vencidos.length} vencido(s)` : "", r.semAnexo.length ? `${r.semAnexo.length} sem anexo` : "", r.vencendo.length ? `${r.vencendo.length} vencendo` : ""].filter(Boolean).join(" · ") || "todos válidos" : "cadastre os documentos"}</div></div>
        <div class="kpi"><div class="kpi-label">Documentos</div><div class="kpi-value">${docs.length}</div><div class="kpi-note">${r.validos} válido(s)</div></div>
        <div class="kpi"><div class="kpi-label">Vencem em breve</div><div class="kpi-value" style="color:${r.vencendo.length ? "var(--orange)" : "var(--text)"}">${r.vencendo.length}</div><div class="kpi-note">${r.proximo ? `próximo: ${esc(r.proximo.d.nome.split(" (")[0].slice(0, 28))} · ${fmtD(r.proximo.d.validade)}` : "—"}</div></div>
        <div class="kpi"><div class="kpi-label">Próxima sessão</div><div class="kpi-value">${prox ? fmtD(prox.data) : "—"}</div><div class="kpi-note">${proxTxt || "nenhuma licitação futura cadastrada"}</div></div>`;

      const sits = [["todos", "Todos"], ["vencendo", "Vencendo"], ["vencido", "Vencidos"], ["sem_anexo", "Sem anexo"]];
      el.querySelector("#doc-filtros").innerHTML = `<span class="muted" style="font-size:12px">Situação:</span>${sits.map(([k, n]) => `<button class="chip ${filtro.sit === k ? "active" : ""}" data-sit="${k}">${n}</button>`).join("")}
        <span class="muted" style="font-size:12px;margin-left:10px">Categoria:</span>${CATEGORIAS.map(([k, n]) => `<button class="chip ${filtro.cat === k ? "active" : ""}" data-cat="${k}">${n}</button>`).join("")}`;

      const lista = docs.filter((d) => { const s = situacao(d, hoje); if (filtro.sit !== "todos" && s.cod !== filtro.sit) return false; if (filtro.cat && d.categoria !== filtro.cat) return false; if (filtro.q && ![d.nome, d.emissor, d.numero, d.obs, catNome(d.categoria)].some((x) => contem(x || "", filtro.q))) return false; return true; });
      const pode = podeEditar();
      el.querySelector("#doc-tbl").innerHTML = lista.length ? `<table><thead><tr>${pode ? '<th style="width:26px"></th>' : ""}<th>Documento</th><th>Emissor / site</th><th>Número</th><th class="num">Emissão</th><th class="num">Validade</th><th>Situação</th><th>Anexo</th><th style="width:150px"></th></tr></thead><tbody>
        ${lista.map((d) => { const s = situacao(d, hoje); const a = d.anexo; const aviso = d.semValidade ? "sem validade" : `aviso ${d.avisoDias ?? 15} dias antes`;
          const prog = s.cod === "vencendo" && d.validade && d.emissao ? Math.min(100, Math.round((1 - s.dias / Math.max(1, Math.round((new Date(d.validade) - new Date(d.emissao)) / 864e5))) * 100)) : null;
          return `<tr data-id="${esc(d.id)}" ${pode ? 'draggable="true"' : ""} class="${s.cod === "vencido" ? "doc-vencido" : ""}">
            ${pode ? `<td class="doc-alca muted" title="Arraste para reordenar">⋮⋮</td>` : ""}
            <td><strong>${esc(d.nome)}</strong><div class="muted" style="font-size:11px">${esc(catNome(d.categoria))} · ${aviso}</div></td>
            <td>${esc(d.emissor || "—")}${d.site ? `<br><a class="doc-link" href="${esc(d.site)}" target="_blank" rel="noopener" title="Abrir o site para emitir/renovar">${esc(dominio(d.site))} ↗</a>` : ""}</td>
            <td>${esc(d.numero || "—")}</td>
            <td class="num">${d.emissao ? fmtD(d.emissao) : "—"}</td>
            <td class="num">${d.semValidade || !d.validade ? "—" : fmtD(d.validade)}</td>
            <td><span class="doc-st" style="color:${s.cor}"><span class="doc-dot" style="background:${s.cod === "sem_validade" ? "var(--line-2)" : s.cor}"></span>${esc(s.txt)}</span>${prog != null ? `<div class="prog" style="width:80px"><div class="prog-fill" style="width:${prog}%;background:var(--orange)"></div></div>` : ""}</td>
            <td>${a?.url ? `<span class="tag tag-gray">${tipoCurto(a.tipo, a.nome)}${a.tamanho ? ` · ${fmtKB(a.tamanho)}` : ""}</span><div class="muted" style="font-size:11px">v${a.versao || 1} · ${a.em ? fmtD(a.em.slice(0, 10)) : ""}${a.por ? ` · ${esc(String(a.por).split("@")[0])}` : ""}</div>` : '<span class="muted">—</span>'}</td>
            <td style="text-align:right;white-space:nowrap">${a?.url ? `<a class="icon-btn sm" href="${esc(a.url)}" target="_blank" rel="noopener" title="Baixar / abrir">${icon("download")}</a>` : ""}
              ${pode ? (s.cod === "sem_anexo" ? `<button class="btn btn-primary btn-sm" data-act="anexar" data-id="${esc(d.id)}">Anexar</button>` : s.cod === "vencido" ? `<button class="btn btn-primary btn-sm" data-act="anexar" data-id="${esc(d.id)}">Substituir</button>` : `<button class="icon-btn sm" data-act="anexar" data-id="${esc(d.id)}" title="Substituir anexo (a versão atual fica no histórico)">${icon("upload")}</button>`) : ""}
              ${pode ? `<button class="icon-btn sm" data-act="editar" data-id="${esc(d.id)}" title="Editar">${icon("edit")}</button>` : ""}
              ${(d.versoes || []).length ? `<button class="icon-btn sm" data-act="versoes" data-id="${esc(d.id)}" title="${(d.versoes || []).length} versão(ões) anterior(es)">${icon("refresh")}</button>` : ""}
              ${isAdmin() ? `<button class="icon-btn sm" data-act="excluir" data-id="${esc(d.id)}" title="Excluir" style="color:var(--red)">${icon("trash")}</button>` : ""}
            </td></tr>`; }).join("")}
      </tbody></table>` : vazio(docs.length ? "Nenhum documento neste filtro" : "Nenhum documento cadastrado", docs.length ? "" : 'Clique em "Documento" — há modelos prontos (CND Federal, FGTS, CNDT, Estadual, Municipal, SICAF, falência, balanço, contrato social…).');
      ligarArrasto();
    };

    // reordenação por arrasto
    const ligarArrasto = () => {
      const tb = el.querySelector("#doc-tbl tbody"); if (!tb || !podeEditar()) return; let arrastando = null;
      tb.querySelectorAll("tr[draggable]").forEach((tr) => {
        tr.addEventListener("dragstart", (e) => { arrastando = tr; tr.classList.add("arrastando"); e.dataTransfer.effectAllowed = "move"; });
        tr.addEventListener("dragend", () => { tr.classList.remove("arrastando"); tb.querySelectorAll(".drop-alvo").forEach((x) => x.classList.remove("drop-alvo")); });
        tr.addEventListener("dragover", (e) => { e.preventDefault(); if (tr !== arrastando) { tb.querySelectorAll(".drop-alvo").forEach((x) => x.classList.remove("drop-alvo")); tr.classList.add("drop-alvo"); } });
        tr.addEventListener("drop", async (e) => { e.preventDefault(); if (!arrastando || tr === arrastando) return;
          const antes = e.offsetY < tr.offsetHeight / 2; tr.parentNode.insertBefore(arrastando, antes ? tr : tr.nextSibling);
          const ids = [...tb.querySelectorAll("tr[data-id]")].map((x) => x.dataset.id); const todos = ordenados(store.get("documentos"));
          // ordem nova: os visíveis na nova sequência; os não visíveis mantêm posição relativa
          const visiveis = new Set(ids); let k = 0; const fila = ids.slice();
          const nova = todos.map((d) => (visiveis.has(d.id) ? store.find("documentos", fila.shift()) : d));
          await Promise.all(nova.map((d, i) => (d.ordem !== i ? store.setItem("documentos", { ...d, ordem: i }) : null))); k++; toast("Ordem do kit atualizada."); });
      });
    };

    el.addEventListener("click", async (e) => {
      const chip = e.target.closest("[data-sit],[data-cat]"); if (chip) { if (chip.dataset.sit) filtro.sit = chip.dataset.sit; else filtro.cat = filtro.cat === chip.dataset.cat ? "" : chip.dataset.cat; return desenhar(); }
      const b = e.target.closest("[data-act]"); if (!b) return; const id = b.dataset.id; const d = id ? store.find("documentos", id) : null;
      if (b.dataset.act === "novo") abrirForm();
      if (b.dataset.act === "editar") abrirForm(d);
      if (b.dataset.act === "anexar") abrirAnexo(d);
      if (b.dataset.act === "versoes") verVersoes(d);
      if (b.dataset.act === "excluir") { if (await confirmar(`Excluir "${d.nome}"? Os anexos deixam de aparecer no kit.`, { ok: "Excluir", perigo: true })) { await store.remove("documentos", id); toast("Documento excluído."); } }
      if (b.dataset.act === "kit") abrirKit(b.dataset.formato);
      if (b.dataset.act === "excel") exportar();
    });
    el.querySelector("#doc-q").addEventListener("input", (e) => { filtro.q = e.target.value.trim(); desenhar(); });

    store.ready().then(desenhar);
    unsub = store.on("*", desenhar);
  },
  destroy() { unsub?.(); unsub = null; },
};

// ---------- formulário ----------
export function abrirFormDocumento(d, pre) { abrirForm(d, pre); }
function abrirForm(d, pre = null) {
  const novo = !d; const m0 = d?.modelo ? modeloPorId(d.modelo) : null; const mp = pre?.modelo ? modeloPorId(pre.modelo) : null;
  if (novo && pre) d = null;
  const { form } = formModal({
    titulo: novo ? "Novo documento" : `Editar documento — ${d.nome}`, largura: "lg", salvarTexto: novo ? "Cadastrar" : "Salvar",
    corpo: `
      ${linha(campo("Modelo padrão", select("modelo", [["", "— escolher (preenche emissor, site e validade) —"], ...MODELOS.map((m) => [m.id, m.nome])], d?.modelo || pre?.modelo || "")), campo("Categoria", select("categoria", CATEGORIAS, d?.categoria || pre?.categoria || mp?.categoria || "fiscal")))}
      ${linha(campo("Nome do documento", inputTxt("nome", d?.nome || (mp ? mp.nome : pre?.nome) || "", 'required placeholder="ex.: Certidão Negativa de Débitos Trabalhistas (CNDT)"')))}
      ${linha(campo("Órgão emissor", inputTxt("emissor", d?.emissor || mp?.emissor || "")), campo("Site de emissão", inputTxt("site", d?.site || mp?.site || "", 'placeholder="https://…"')), campo("Número", inputTxt("numero", d?.numero || "")))}
      ${linha(campo("Data de emissão", inputData("emissao", d?.emissao || "")), `<label class="field"><span>Validade <span class="muted" id="val-dica"></span></span>${inputData("validade", d?.validade || "")}</label>`, campo("Avisar com antecedência (dias)", inputNum("avisoDias", d?.avisoDias ?? (m0?.avisoDias ?? mp?.avisoDias ?? 15), 'min="0" step="1"')))}
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin:2px 0 10px"><input type="checkbox" name="semValidade" ${d?.semValidade || (!d && mp && mp.validadeDias === null && !/balanco/.test(mp.id)) ? "checked" : ""}> Documento sem validade (contrato social, atestado, RG…)</label>
      ${linha(campo("Observações", textarea("obs", d?.obs || pre?.obs || "", 'rows="2"')))}
      ${linha(`<div class="field"><span>${d?.anexo?.url ? "Anexo" : "Anexo (opcional agora; pode anexar depois)"}</span><label class="dropzone dz-anexo"><input type="file" name="arquivo" hidden accept=".pdf,.jpg,.jpeg,.png,.docx,.doc"><span class="dz-anexo-txt">${d?.anexo?.url ? `${icon("check", "ic-inline")} ${esc(d.anexo.nome || "anexo atual")} (v${d.anexo.versao || 1}) — clique para substituir; a versão atual fica no histórico` : "Clique para anexar o PDF/imagem"}</span></label>${d?.anexo?.url ? `<a class="help" href="${esc(d.anexo.url)}" target="_blank" rel="noopener">abrir anexo atual</a>` : ""}</div>`)}`,
    onAberto(f) {
      const dias = () => { const m = modeloPorId(f.modelo.value); return m ? m.validadeDias : (+f.dataset.validadeDias || null); };
      const recalc = (forcar) => { const m = modeloPorId(f.modelo.value); const vd = dias(); const dica = f.querySelector("#val-dica");
        if (f.semValidade.checked) { f.validade.value = ""; f.validade.disabled = true; dica.textContent = ""; return; } f.validade.disabled = false;
        if (vd && f.emissao.value && (forcar || !f.validade.value)) f.validade.value = calcularValidade(f.emissao.value, vd);
        dica.textContent = vd ? `(calculada: ${vd} dias — editável)` : m && m.validadeDias === null ? "(modelo sem validade)" : ""; };
      f.modelo.addEventListener("change", () => { const m = modeloPorId(f.modelo.value); if (!m) return;
        if (!f.nome.value || novo) f.nome.value = m.nome; f.categoria.value = m.categoria; if (!f.emissor.value || novo) f.emissor.value = m.emissor; if (!f.site.value || novo) f.site.value = m.site;
        f.avisoDias.value = m.avisoDias; const semVal = m.validadeDias === null && !/balanco/.test(m.id); f.semValidade.checked = semVal; if (semVal || m.validadeDias) f.validade.value = ""; if (m.obs && !f.obs.value) f.obs.value = m.obs; recalc(true); });
      f.emissao.addEventListener("change", () => recalc(true)); f.semValidade.addEventListener("change", () => recalc(false));
      if (d?.validade && d?.emissao) { const dd = Math.round((new Date(d.validade) - new Date(d.emissao)) / 864e5); if (dd > 0) f.dataset.validadeDias = dd; }
      recalc(false);
      f.querySelector(".dz-anexo input")?.addEventListener("change", (e) => { const fl = e.target.files[0]; f.querySelector(".dz-anexo-txt").textContent = fl ? `${fl.name} (${fmtKB(fl.size)}) — será enviado ao salvar` : "Clique para anexar o PDF/imagem"; });
    },
    async onSalvar(f) {
      const v = lerForm(f); if (!v.nome.trim()) throw new Error("Informe o nome do documento.");
      const semValidade = !!f.semValidade.checked; if (!semValidade && v.emissao && !v.validade) throw new Error("Informe a validade (ou marque 'sem validade').");
      const id = d?.id || newId(); const docs = store.get("documentos");
      const base = { ...(d || { criadoEm: new Date().toISOString(), ordem: docs.length ? Math.max(...docs.map((x) => x.ordem ?? 0)) + 1 : 0 }), id, nome: v.nome.trim(), categoria: v.categoria, modelo: v.modelo || "", emissor: v.emissor.trim(), site: v.site.trim(), numero: v.numero.trim(), emissao: v.emissao || "", validade: semValidade ? "" : (v.validade || ""), semValidade, avisoDias: +v.avisoDias || 0, obs: v.obs.trim() };
      const arq = f.querySelector('input[name=arquivo]')?.files?.[0];
      if (arq) { toast("Enviando anexo…", "info"); const atual = d?.anexo; const versao = (atual?.versao || (atual?.url ? 1 : 0)) + 1; base.anexo = await enviar(id, arq, versao);
        if (atual?.url) base.versoes = [{ ...atual, validadeAntiga: d.validade || "", emissaoAntiga: d.emissao || "", numeroAntigo: d.numero || "" }, ...(d.versoes || [])].slice(0, 20); }
      await store.setItem("documentos", base); closeModal(); toast(novo ? "Documento cadastrado." : "Documento salvo.");
    },
  });
}

// ---------- anexar / substituir ----------
async function enviar(id, file, versao) {
  if (file.size > LIMITE_ANEXO) throw new Error("Arquivo muito grande (máximo 15 MB).");
  const path = `anexos/documentos/${id}/v${versao}_${Date.now()}_${file.name.replace(/[^\w.\-]+/g, "_")}`;
  const r = ref(storage, path); await uploadBytes(r, file, { contentType: file.type || "application/octet-stream", customMetadata: { nome: file.name } });
  return { url: await getDownloadURL(r), path, nome: file.name, tipo: file.type || "", tamanho: file.size, versao, em: new Date().toISOString(), por: store.usuarioAtual || "" };
}
function abrirAnexo(d) {
  const atual = d.anexo; const m = d.modelo ? modeloPorId(d.modelo) : null;
  formModal({
    titulo: `${atual?.url ? "Substituir" : "Anexar"} — ${d.nome}`, salvarTexto: atual?.url ? "Substituir anexo" : "Anexar",
    corpo: `
      ${atual?.url ? `<p class="muted" style="font-size:12.5px;margin:0 0 10px">A versão atual (v${atual.versao || 1}, ${fmtD((atual.em || "").slice(0, 10))}${d.validade ? `, validade ${fmtD(d.validade)}` : ""}) fica guardada no histórico.</p>` : ""}
      ${linha(`<div class="field"><span>Arquivo</span><label class="dropzone dz-anexo"><input type="file" name="arquivo" hidden required accept=".pdf,.jpg,.jpeg,.png,.docx,.doc"><span class="dz-anexo-txt">Clique para escolher o PDF/imagem</span></label></div>`)}
      ${d.semValidade ? "" : linha(campo("Nova data de emissão", inputData("emissao", hojeIso())), `<label class="field"><span>Nova validade <span class="muted" id="val-dica2"></span></span>${inputData("validade", "")}</label>`, campo("Número (novo)", inputTxt("numero", "")))}`,
    onAberto(f) {
      f.querySelector(".dz-anexo input").addEventListener("change", (e) => { const fl = e.target.files[0]; f.querySelector(".dz-anexo-txt").textContent = fl ? `${fl.name} (${fmtKB(fl.size)})` : "Clique para escolher o PDF/imagem"; });
      if (f.emissao) { const vd = m?.validadeDias || (d.validade && d.emissao ? Math.round((new Date(d.validade) - new Date(d.emissao)) / 864e5) : null);
        const rec = () => { if (vd && f.emissao.value) { f.validade.value = calcularValidade(f.emissao.value, vd); f.querySelector("#val-dica2").textContent = `(calculada: ${vd} dias — editável)`; } }; f.emissao.addEventListener("change", rec); rec(); }
    },
    async onSalvar(f) {
      const file = f.querySelector("input[name=arquivo]").files[0]; if (!file) throw new Error("Escolha o arquivo.");
      const v = lerForm(f); const versao = (atual?.versao || (atual?.url ? 1 : 0)) + 1;
      toast("Enviando anexo…", "info"); const novo = await enviar(d.id, file, versao);
      const versoes = atual?.url ? [{ ...atual, validadeAntiga: d.validade || "", emissaoAntiga: d.emissao || "", numeroAntigo: d.numero || "" }, ...(d.versoes || [])].slice(0, 20) : (d.versoes || []);
      const upd = { ...store.find("documentos", d.id), anexo: novo, versoes };
      if (!d.semValidade && f.emissao) { if (v.emissao) upd.emissao = v.emissao; if (v.validade) upd.validade = v.validade; if (v.numero?.trim()) upd.numero = v.numero.trim(); }
      await store.setItem("documentos", upd); closeModal(); toast(`Anexo v${versao} salvo.`);
    },
  });
}
function verVersoes(d) {
  openModal({ titulo: `Versões anteriores — ${d.nome}`, corpo: `<div class="list">${(d.versoes || []).map((v) => h`<div class="list-item"><div class="list-main"><div class="list-title">v${v.versao || "?"} · ${fmtD((v.em || "").slice(0, 10))}${v.por ? ` · ${String(v.por).split("@")[0]}` : ""}</div><div class="list-sub">${v.nome || ""}${v.tamanho ? ` · ${fmtKB(v.tamanho)}` : ""}${v.validadeAntiga ? ` · validade ${fmtD(v.validadeAntiga)}` : ""}${v.numeroAntigo ? ` · nº ${v.numeroAntigo}` : ""}</div></div><a class="btn btn-ghost btn-sm" href="${v.url}" target="_blank" rel="noopener">${raw(icon("download"))} Baixar</a></div>`).join("") || vazio("Sem versões anteriores")}</div>` });
}

// ---------- kit (ZIP / PDF único) ----------
export function gerarKitIds(formato, ids, rotulo = "") { abrirKit(formato, ids, rotulo); }
function abrirKit(formato, soIds = null, rotulo = "") {
  const docs = ordenados(store.get("documentos")).filter((d) => d.anexo?.url && (!soIds || soIds.includes(d.id))); if (!docs.length) return toast("Nenhum documento com anexo.", "aviso");
  if (soIds) docs.sort((a, b) => soIds.indexOf(a.id) - soIds.indexOf(b.id));
  const hoje = hojeIso();
  formModal({
    titulo: (formato === "zip" ? "Baixar ZIP com os documentos" : "PDF único do kit de habilitação") + (rotulo ? ` — ${rotulo}` : ""), salvarTexto: formato === "zip" ? "Gerar ZIP" : "Gerar PDF", largura: "lg",
    corpo: `
      <p class="muted" style="font-size:12.5px;margin:0 0 10px">${formato === "zip" ? "Cada documento vira um arquivo numerado na ordem do kit." : "Capa com índice (nome, número, emissão, validade e página) e um cabeçalho discreto em cada documento. Imagens viram páginas; arquivos Word ficam de fora (aparecem no aviso)."} O arquivo é montado no servidor e baixado em seguida.</p>
      ${linha(`<label class="field field-inline" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="soValidos" checked> <span>Só documentos válidos (deixa de fora vencidos)</span></label>`, formato === "pdf" ? `<label class="field field-inline" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="capa" checked> <span>Capa com índice</span></label>` : "")}
      <div class="field"><span>Documentos incluídos</span><div class="table-wrap" style="max-height:320px;overflow:auto"><table><tbody>${docs.map((d, i) => { const s = situacao(d, hoje); return `<tr><td style="width:30px"><input type="checkbox" name="d_${i}" ${s.cod === "vencido" ? "" : "checked"} data-cod="${s.cod}"></td><td>${esc(d.nome)}<div class="muted" style="font-size:11px">${esc(catNome(d.categoria))}${d.validade && !d.semValidade ? ` · validade ${fmtD(d.validade)}` : ""} · ${tipoCurto(d.anexo.tipo, d.anexo.nome)}${d.anexo.tamanho ? ` ${fmtKB(d.anexo.tamanho)}` : ""}</div></td><td>${tag(s.txt, s.cls)}</td></tr>`; }).join("")}</tbody></table></div></div>
      <p class="muted" id="kit-tam" style="font-size:12px;margin:6px 0 0"></p>`,
    onAberto(f) {
      const tam = () => { const sel = docs.filter((_, i) => f[`d_${i}`].checked); const t = sel.reduce((s, d) => s + (d.anexo.tamanho || 0), 0); f.querySelector("#kit-tam").textContent = `${sel.length} documento(s) · ≈ ${fmtKB(t)}${t > 50 * 1048576 ? " — acima de 50 MB: considere gerar por categoria" : ""}`; };
      f.soValidos.addEventListener("change", () => { docs.forEach((d, i) => { const cb = f[`d_${i}`]; if (cb.dataset.cod === "vencido") cb.checked = !f.soValidos.checked; }); tam(); });
      f.addEventListener("change", tam); tam();
    },
    async onSalvar(f) {
      const ids = docs.filter((_, i) => f[`d_${i}`].checked).map((d) => d.id); if (!ids.length) throw new Error("Selecione ao menos um documento.");
      const btn = document.getElementById("mf-salvar"); btn.textContent = "Montando…";
      const fn = httpsCallable(functions, "gerarKitDocumentos", { timeout: 300000 });
      let r; try { r = await fn({ formato, ids, capa: !!f.capa?.checked }); } catch (e) { throw new Error(/not-found|NOT_FOUND|404/i.test(e?.message || "") ? "A função do kit ainda não foi publicada no servidor." : (e?.message || "Falha ao montar o kit.")); }
      const { url, nome, avisos = [] } = r.data; closeModal();
      const a = document.createElement("a"); a.href = url; a.download = nome; a.target = "_blank"; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
      toast(`${nome} pronto${avisos.length ? ` · ${avisos.join("; ")}` : ""}.`, avisos.length ? "aviso" : "ok", 8000);
    },
  });
}

async function exportar() {
  const hoje = hojeIso(); const docs = ordenados(store.get("documentos"));
  const colunas = [["ordem", "Ordem", 6], ["nome", "Documento", 48], ["cat", "Categoria", 18], ["emissor", "Emissor", 26], ["site", "Site", 34], ["numero", "Número", 18], ["emissao", "Emissão", 12], ["validade", "Validade", 12], ["sit", "Situação", 18], ["anexo", "Anexo", 30], ["versao", "Versão", 7]].map(([chave, titulo, largura]) => ({ chave, titulo, largura }));
  const rows = docs.map((d, i) => { const s = situacao(d, hoje); return { ordem: i + 1, nome: d.nome, cat: catNome(d.categoria), emissor: d.emissor || "", site: d.site || "", numero: d.numero || "", emissao: d.emissao ? fmtD(d.emissao) : "", validade: d.semValidade ? "sem validade" : (d.validade ? fmtD(d.validade) : ""), sit: s.txt, anexo: d.anexo?.url ? (d.anexo.nome || "sim") : "—", versao: d.anexo?.versao || "" }; });
  await exportarExcelFormatado([{ nome: "Documentos", titulo: `Documentos de habilitação — ${fmtD(hoje)}`, colunas, rows }], `documentos_habilitacao_${hoje}`);
}
