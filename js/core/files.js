// Anexos: upload para o Firebase Storage e exibição de anexos antigos.
//
// Compatibilidade com o legado: um campo de anexo pode conter
//   - uma URL https do Storage (formato novo e do legado após sincronizar), ou
//   - um JSON {name,type,data:"data:..."} (anexo antigo guardado em base64).
import { storage } from "./firebase.js?v=20261219-130020";
import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-storage.js";
import { icon } from "./ui.js?v=20261219-130020";
import { esc } from "./utils.js?v=20261219-130020";

export const LIMITE_ANEXO = 15 * 1024 * 1024; // 15 MB

// uploadAnexo("licitacoes", id, "editalData", file) -> URL
export async function uploadAnexo(colecao, id, campo, file) {
  if (file.size > LIMITE_ANEXO) throw new Error("Arquivo muito grande (máximo 15 MB).");
  const r = ref(storage, `anexos/${colecao}/${id}/${campo}`);
  await uploadBytes(r, file, { contentType: file.type || "application/octet-stream", customMetadata: { nome: file.name } });
  return getDownloadURL(r);
}

// Interpreta o valor salvo no campo
export function anexoInfo(valor, nome = "") {
  if (!valor) return null;
  if (typeof valor === "string" && valor.startsWith("https://")) return { url: valor, nome: nome || "", legado: false };
  try { const o = JSON.parse(valor); if (o?.data) return { data: o.data, nome: o.name || nome || "arquivo", tipo: o.type || "", legado: true }; } catch {}
  return null;
}

// Botões "ver" / "baixar" para um anexo
export function anexoBotoes(valor, rotulo = "Anexo", nome = "") {
  const a = anexoInfo(valor, nome);
  if (!a) return "";
  if (!a.legado) return `<a class="tag tag-green" href="${esc(a.url)}" target="_blank" rel="noopener" title="${esc(a.nome || rotulo)}">${icon("link", "ic-inline")} ${esc(rotulo)}</a>`;
  return `<button type="button" class="tag tag-green" data-anexo-legado="${esc(valor)}" title="${esc(a.nome)}">${icon("file", "ic-inline")} ${esc(rotulo)}</button>`;
}

// Abre anexos antigos (base64) em nova aba
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-anexo-legado]");
  if (!b) return;
  const a = anexoInfo(b.dataset.anexoLegado);
  if (!a?.data) return;
  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(a.tipo.includes("pdf") ? `<iframe src="${a.data}" style="width:100%;height:100%;border:0"></iframe>` : `<img src="${a.data}" style="max-width:100%">`);
});

// Campo de arquivo (dropzone) para formulários. Retorna HTML; o módulo lê
// o <input type=file> pelo name e decide se faz upload ao salvar.
export function campoAnexo(label, name, valorAtual = "", nomeAtual = "") {
  const a = anexoInfo(valorAtual, nomeAtual);
  return `<div class="field"><span>${esc(label)}</span>
    <label class="dropzone dz-anexo">
      <input type="file" name="${esc(name)}" hidden>
      <span class="dz-anexo-txt">${a ? `${icon("check", "ic-inline")} ${esc(a.nome || "Anexo atual")} — clique para substituir` : "Clique para anexar"}</span>
    </label>
    ${a && !a.legado ? `<a class="help" href="${esc(a.url)}" target="_blank" rel="noopener">abrir anexo atual</a>` : ""}
  </div>`;
}

// Liga a troca de arquivo ao texto da dropzone
export function ligarDropzones(form) {
  form.querySelectorAll(".dz-anexo input[type=file]").forEach((inp) => inp.addEventListener("change", () => {
    const f = inp.files[0]; const txt = inp.closest(".dz-anexo").querySelector(".dz-anexo-txt");
    txt.textContent = f ? `${f.name} (${(f.size / 1024 / 1024).toFixed(1)} MB) — será enviado ao salvar` : "Clique para anexar";
  }));
}

// ---------- Vários anexos num registro (lista) ----------
// Formato salvo: r.anexos = [{ url, nome, tamanho, data, por }]. HTML do campo + leitura no salvar.
export function campoAnexos(label, name, lista = [], { dica = "" } = {}) {
  const itens = (lista || []).map((a, i) => `<div class="list-item anx-item" data-anx="${i}"><div class="list-main"><div class="list-title"><a href="${esc(a.url)}" target="_blank" rel="noopener">${icon("file", "ic-inline")} ${esc(a.nome || "arquivo")}</a></div><div class="muted" style="font-size:11.5px">${a.data ? new Date(a.data).toLocaleDateString("pt-BR") : ""}${a.por ? ` · ${esc(String(a.por).split("@")[0])}` : ""}${a.tamanho ? ` · ${(a.tamanho / 1024 / 1024).toFixed(1)} MB` : ""}</div></div><button type="button" class="icon-btn sm anx-rm" title="Remover este anexo ao salvar">${icon("x")}</button></div>`).join("");
  return `<div class="field anx-campo" style="grid-column:1/-1" data-anx-campo="${esc(name)}"><span>${esc(label)}${dica ? ` · <span class="muted" style="font-weight:400;text-transform:none;letter-spacing:0">${esc(dica)}</span>` : ""}</span>
    <div class="list anx-lista">${itens || `<div class="muted" style="font-size:12.5px;padding:6px 2px">Nenhum anexo.</div>`}</div>
    <label class="dropzone dz-anexos" style="margin-top:6px;padding:10px"><input type="file" name="${esc(name)}" hidden multiple><span class="dz-anexos-txt">Clique para adicionar arquivos (vários de uma vez)</span></label>
    <input type="hidden" name="${esc(name)}_rm" value=""></div>`;
}
// Liga remoção (marca o índice para excluir ao salvar) e texto da dropzone
export function ligarAnexos(form) {
  form.querySelectorAll(".anx-campo").forEach((c) => {
    const rm = c.querySelector(`[name="${c.dataset.anxCampo}_rm"]`);
    c.addEventListener("click", (e) => { const b = e.target.closest(".anx-rm"); if (!b) return; const it = b.closest(".anx-item"); it.classList.toggle("anx-removido"); it.style.opacity = it.classList.contains("anx-removido") ? ".45" : "";
      rm.value = [...c.querySelectorAll(".anx-item.anx-removido")].map((x) => x.dataset.anx).join(","); });
    const inp = c.querySelector(".dz-anexos input[type=file]"); inp.addEventListener("change", () => { const fs = [...inp.files]; c.querySelector(".dz-anexos-txt").textContent = fs.length ? `${fs.length} arquivo(s): ${fs.map((f) => f.name).join(", ").slice(0, 120)} — será(ão) enviado(s) ao salvar` : "Clique para adicionar arquivos (vários de uma vez)"; });
  });
}
// Lê o campo no salvar: remove os marcados, envia os novos. Devolve a lista atualizada.
export async function salvarAnexos(form, name, colecao, id, lista = [], por = "") {
  const rmIdx = new Set(String(form.querySelector(`[name="${name}_rm"]`)?.value || "").split(",").filter(Boolean).map(Number));
  let out = (lista || []).filter((_, i) => !rmIdx.has(i));
  const files = [...(form.querySelector(`[name="${name}"]`)?.files || [])];
  for (const f of files) {
    if (f.size > LIMITE_ANEXO) throw new Error(`"${f.name}" é muito grande (máximo 15 MB).`);
    const campo = `${name}_${Date.now()}_${f.name.replace(/[^\w.-]+/g, "_").slice(0, 60)}`;
    const url = await uploadAnexo(colecao, id, campo, f);
    out = [...out, { url, nome: f.name, tamanho: f.size, data: new Date().toISOString(), por }];
  }
  return out;
}
