import OpenAI from "openai";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Kaynak = { title: string; url: string };
type Aday = { id: string; baslik: string; akim: string; neden: string; hook: string; adim: string[]; cta: string; not: string; son: string; kaynaklar: Kaynak[]; karar: "onay" | "gec" | null };
type Trend = { tarih?: string; deneme?: string; durum?: string; hata?: string; adaylar?: Aday[]; gecmis?: string[] };

const HAFTA = 7 * 864e5;
const yazi = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const yetkisiz = () => NextResponse.json({ error: "Yönetici girişi gerekiyor." }, { status: 401 });
async function yoneticiMi() { try { await requireAdmin(); return true; } catch { return false; } }
async function oku(): Promise<Trend> { return ((await db()`select deger from fabrika_ayar where anahtar = 'trend'`)[0]?.deger as Trend) ?? {}; }
async function yaz(t: Trend) { const sql = db(); await sql`insert into fabrika_ayar(anahtar, deger) values('trend', ${sql.json(t as never)}) on conflict(anahtar) do update set deger = excluded.deger, guncellendi = now()`; }

function coz(ham: string, bugun: Date): Aday[] {
  const a = ham.indexOf("{"), b = ham.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("Tarama sonucu okunamadı.");
  const liste = (JSON.parse(ham.slice(a, b + 1)) as { adaylar?: unknown }).adaylar;
  if (!Array.isArray(liste)) throw new Error("Tarama sonucu okunamadı.");
  const son = new Date(bugun.getTime() + 4 * HAFTA).toISOString().slice(0, 10);
  return liste.filter((x): x is Record<string, unknown> => !!x && typeof x === "object").map(x => ({
    id: randomUUID(), baslik: yazi(x.baslik, 80), akim: yazi(x.akim, 300), neden: yazi(x.neden, 300), hook: yazi(x.hook, 160),
    adim: Array.isArray(x.adim) ? x.adim.map(y => yazi(y, 200)).filter(Boolean).slice(0, 7) : [],
    cta: yazi(x.cta, 160), not: yazi(x.not, 300), son, karar: null,
    // Kaynağı olmayan aday gösterilmez.
    kaynaklar: (Array.isArray(x.kaynaklar) ? x.kaynaklar : []).filter((k): k is Record<string, unknown> => !!k && typeof k === "object").map(k => ({ title: yazi(k.title, 120) || "Kaynak", url: yazi(k.url, 600) })).filter(k => /^https:\/\//i.test(k.url)).slice(0, 3)
  })).filter(x => x.baslik && x.akim && x.hook && x.adim.length >= 2 && x.kaynaklar.length).slice(0, 5);
}

export async function POST(request: Request) {
  if (!(await yoneticiMi())) return yetkisiz();
  let eski: Trend = {};
  try {
    const govde = await request.json().catch(() => ({})), simdi = new Date(), sql = db();
    eski = await oku();
    if (!govde?.zorla && eski.tarih && simdi.getTime() - Date.parse(eski.tarih) < HAFTA) return NextResponse.json({ trend: eski });
    // Telefon ve bilgisayar aynı anda açılırsa kredi iki kez harcanmasın.
    const kilit = await sql`insert into fabrika_ayar(anahtar, deger) values('trend_kilit', '{}'::jsonb) on conflict(anahtar) do update set guncellendi = now() where fabrika_ayar.guncellendi < now() - interval '6 minutes' returning anahtar`;
    if (!kilit.length) return NextResponse.json({ trend: { ...eski, durum: "suruyor" } });
    await yaz({ ...eski, durum: "suruyor", deneme: simdi.toISOString() });

    const apiKey = process.env.OPENAI_API_KEY, model = process.env.OPENAI_GENERATION_MODEL || process.env.OPENAI_ANALYSIS_MODEL;
    if (!apiKey || !model) throw new Error("OpenAI ayarı eksik.");
    const once = [...(eski.adaylar || []).map(x => x.baslik), ...(eski.gecmis || [])].slice(0, 40);
    const sistem = [
      "Sen Mersin'deki küçük bir yardım derneğinin kısa video editörüsün. Görevin, şu an gerçekten dönen Instagram Reels, TikTok ve YouTube Shorts akımlarını web araştırmasıyla bulup derneğe uyarlamak.",
      "Yalnızca web araştırmasında gördüğün, son 60 gün içinde yayımlanmış veya güncellenmiş kaynaklarda geçen akımları yaz. Kaynağın adresini uydurma. Instagram'ın içini gördüğünü iddia etme.",
      "En az iki aday Türkiye'de konuşulan bir akım olsun; bulamazsan bunu zorlama, eksik bırak.",
      "Çekimi iki kişi (Mehmet ve dernek başkanı, Mehmet ona Hacı Abi der) bir telefonla yapabilmeli. Lisanslı müzik şart olmamalı.",
      "Yardım alanın yüzü, adı, evi görünmez. Yoksulluk üzerinden mizah yapılmaz. Acındırma yok. Siyasi, dini tartışmalı veya tehlikeli akımları alma.",
      "Dernek hakkında rakam veya olay uydurma. Hook en fazla 9 kelime, Türkçe ve doğal olsun.",
      'Yanıtın yalnızca geçerli JSON olsun: {"adaylar":[{"baslik":string,"akim":"akım nasıl işliyor, tek cümle","neden":"derneğe nasıl uyar, tek cümle","hook":string,"adim":[3-6 kısa sahne],"cta":string,"not":string,"kaynaklar":[{"title":string,"url":string}]}]}. En fazla 5 aday.'
    ].join("\n");
    const kullanici = JSON.stringify({ bugun: simdi.toISOString().slice(0, 10), hesaptaNeTuttu: yazi(govde?.ozet, 600) || null, bunlariTekrarEtme: once });
    const client = new OpenAI({ apiKey, maxRetries: 0 });
    const yanit = await client.responses.create({ model, store: false, max_output_tokens: 14000, tools: [{ type: "web_search", search_context_size: "medium" }], tool_choice: "required", input: [{ role: "system", content: sistem }, { role: "user", content: kullanici }] });
    if (yanit.status === "incomplete" && !yanit.output_text) throw new Error("Tarama yarım kaldı.");
    const yeni = coz(yanit.output_text || "", simdi);
    if (!yeni.length) throw new Error("Kaynağı olan aday çıkmadı.");
    const guncel = await oku();
    const onayli = (guncel.adaylar || []).filter(x => x.karar === "onay" && x.son >= simdi.toISOString().slice(0, 10));
    const trend: Trend = { tarih: simdi.toISOString(), deneme: simdi.toISOString(), durum: "tamam", adaylar: [...yeni, ...onayli].slice(0, 20), gecmis: once };
    await yaz(trend);
    return NextResponse.json({ trend });
  } catch (error) {
    console.error("trend", error);
    const ham = error instanceof Error ? error.message : "";
    const mesaj = /insufficient_quota|billing|quota/i.test(ham) ? "OpenAI kredisi bitmiş." : /api key|authentication/i.test(ham) ? "OpenAI anahtarı geçersiz." : /^(Tarama|Kaynağı|OpenAI ayarı)/.test(ham) ? ham : "Tarama tamamlanamadı.";
    const trend: Trend = { ...eski, durum: "hata", hata: mesaj, deneme: new Date().toISOString() };
    try { await yaz(trend); } catch { /* veritabanı da kapalı */ }
    return NextResponse.json({ trend });
  }
}

export async function PUT(request: Request) {
  if (!(await yoneticiMi())) return yetkisiz();
  try {
    const { id, karar } = await request.json();
    if (karar !== "onay" && karar !== "gec") return NextResponse.json({ error: "Geçersiz karar." }, { status: 400 });
    const t = await oku(), x = t.adaylar?.find(y => y.id === id);
    if (!x) return NextResponse.json({ error: "Aday bulunamadı." }, { status: 404 });
    x.karar = karar; await yaz(t);
    return NextResponse.json({ ok: true });
  } catch (error) { console.error("trend", error); return NextResponse.json({ error: "Kaydedilemedi." }, { status: 500 }); }
}
