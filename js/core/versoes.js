// Versões de emissão da proposta (V1, V2…): cada geração de PDF com conteúdo diferente da última vira uma versão.
// p.emissoes = [{ v, data, por, total, assinatura, motivo, mudancas: [texto] }]; p._motivoProximaVersao = texto sugerido pela convocação/desclassificação.
import { store } from "./store.js?v=20270102-132034";
import { propTotal } from "./domain.js?v=20270102-132034";

const r2 = (v) => Math.round((+v || 0) * 100) / 100;
// Conteúdo que, se mudar, gera versão nova: itens (nº, qtd, preço, marca, código) e condições comerciais
export function assinaturaProposta(p) {
  const itens = (p.itens || []).map((i) => [String(i.num ?? ""), r2(i.qtd), r2(i.preco), String(i.marca || ""), String(i.codigo || "")]).sort((a, b) => String(a[0]).localeCompare(String(b[0]), "pt-BR", { numeric: true }));
  const cond = [p.validade || "", p.prazoEntrega || "", p.prazoPagamento || "", p.garantia || ""];
  return JSON.stringify({ itens, cond });
}
export const emissoesDe = (p) => (Array.isArray(p?.emissoes) ? p.emissoes : []);
export const versaoAtual = (p) => emissoesDe(p).length ? emissoesDe(p)[emissoesDe(p).length - 1] : null;
// Próxima versão a emitir: reaproveita a última se nada mudou
export function proximaVersao(p) {
  const ult = versaoAtual(p); const ass = assinaturaProposta(p);
  if (ult && ult.assinatura === ass) return { v: ult.v, nova: false, anterior: emissoesDe(p)[emissoesDe(p).length - 2] || null, ult };
  return { v: (ult?.v || 0) + 1, nova: true, anterior: ult, ult };
}
// Diferenças legíveis entre a proposta de agora e a assinatura anterior
export function mudancasDesde(p, assinaturaAnterior) {
  if (!assinaturaAnterior) return [];
  let antes; try { antes = JSON.parse(assinaturaAnterior); } catch { return []; }
  const mapa = new Map((antes.itens || []).map((x) => [x[0], x])); const out = []; const fmtV = (v) => (+v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  (p.itens || []).forEach((i) => { const k = String(i.num ?? ""); const a = mapa.get(k);
    if (!a) { out.push(`item ${k} incluído`); return; } mapa.delete(k);
    if (r2(a[2]) !== r2(i.preco)) out.push(`item ${k}: preço ${fmtV(a[2])} → ${fmtV(i.preco)}`);
    if (r2(a[1]) !== r2(i.qtd)) out.push(`item ${k}: qtd ${a[1]} → ${r2(i.qtd)}`);
    if (String(a[3]) !== String(i.marca || "")) out.push(`item ${k}: marca ${a[3] || "—"} → ${i.marca || "—"}`); });
  mapa.forEach((_, k) => out.push(`item ${k} retirado`));
  const agora = JSON.parse(assinaturaProposta(p)); if (JSON.stringify(agora.cond) !== JSON.stringify(antes.cond || [])) out.push("condições comerciais alteradas");
  return out;
}
// Registra a emissão (se houve mudança) e devolve a proposta atualizada + dados para o PDF
export async function registrarEmissao(p, motivo = "") {
  const px = proximaVersao(p);
  if (!px.nova) return { p, versao: px.v, anterior: px.anterior, emissao: px.ult };
  const emissao = { v: px.v, data: new Date().toISOString(), por: store.usuarioAtual || "", total: r2(propTotal(p)), assinatura: assinaturaProposta(p), motivo: (motivo || p._motivoProximaVersao || "").trim(), mudancas: mudancasDesde(p, px.anterior?.assinatura) };
  const novo = { ...p, emissoes: [...emissoesDe(p), emissao] }; delete novo._motivoProximaVersao;
  await store.setItem("propostas", novo);
  return { p: novo, versao: px.v, anterior: px.anterior, emissao };
}
// Marca o motivo sugerido para a próxima versão (convocação, desclassificação, reequilíbrio) — gravado junto com a proposta
export const comMotivoProximaVersao = (p, texto) => ({ ...p, _motivoProximaVersao: [p._motivoProximaVersao, texto].filter(Boolean).join(" · ") });
