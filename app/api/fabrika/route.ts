import { NextResponse } from "next/server";
import { createSessionToken, requireAdmin, sessionCookie, sessionMaxAge } from "@/lib/auth";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let hazir: Promise<unknown> | undefined;
// Aynı anda gelen iki istek tabloyu birlikte kurmaya kalkarsa ikincisi hata sayılmaz.
const varsaGec = (error: { code?: string }) => { if (!["23505", "42P07", "42710"].includes(error?.code || "")) throw error; };
function tablolar() {
  if (!hazir) {
    const sql = db();
    hazir = sql`create table if not exists fabrika_kayit (id bigint primary key, icerik jsonb not null, silindi boolean not null default false, guncellendi timestamptz not null default now())`.catch(varsaGec)
      .then(() => sql`create table if not exists fabrika_ayar (anahtar text primary key, deger jsonb not null, guncellendi timestamptz not null default now())`.catch(varsaGec))
      .then(() => sql`create table if not exists fabrika_video (id bigint primary key, icerik jsonb not null, silindi boolean not null default false, guncellendi timestamptz not null default now())`.catch(varsaGec))
      .then(() => sql`create table if not exists fabrika_hafta (id bigint primary key, icerik jsonb not null, guncellendi timestamptz not null default now())`.catch(varsaGec))
      .catch((error: unknown) => { hazir = undefined; throw error; });
  }
  return hazir;
}
async function yoneticiMi() { try { await requireAdmin(); return true; } catch { return false; } }
const kisalt = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
const adet = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);
const yetkisiz = () => NextResponse.json({ error: "Yönetici girişi gerekiyor." }, { status: 401 });
const hata = (error: unknown) => { console.error("fabrika", error); return NextResponse.json({ error: "Kayıt sunucusuna ulaşılamadı." }, { status: 500 }); };

// Rakamlar herkese açık; kayıtlılar, videolar, haftalık plan ve trend adayları yalnızca yöneticiye döner.
export async function GET() {
  try {
    await tablolar();
    const sql = db(), yonetici = await yoneticiMi();
    const ayar = await sql`select deger from fabrika_ayar where anahtar = 'veri'`;
    const satirlar = yonetici ? await sql`select id, icerik, silindi from fabrika_kayit order by id desc limit 1000` : [];
    const videolar = yonetici ? await sql`select id, icerik, silindi from fabrika_video order by id desc limit 2000` : [];
    const haftalar = yonetici ? await sql`select id, icerik from fabrika_hafta order by id desc limit 120` : [];
    const trend = yonetici ? await sql`select deger from fabrika_ayar where anahtar = 'trend'` : [];
    const yanit = NextResponse.json({
      yonetici, veri: ayar[0]?.deger ?? null,
      kayitlar: satirlar.map(s => s.silindi ? { id: Number(s.id), silindi: true } : { ...(s.icerik as object), id: Number(s.id) }),
      videolar: videolar.map(s => s.silindi ? { id: Number(s.id), silindi: true } : { ...(s.icerik as object), id: Number(s.id) }),
      haftalar: haftalar.map(s => ({ ...(s.icerik as object), id: Number(s.id) })),
      trend: trend[0]?.deger ?? null
    });
    // Siteyi kullandıkça giriş uzar; 60 gün hiç açılmazsa düşer.
    if (yonetici) yanit.cookies.set(sessionCookie, createSessionToken(), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: sessionMaxAge });
    return yanit;
  } catch (error) { return hata(error); }
}

export async function PUT(request: Request) {
  if (!(await yoneticiMi())) return yetkisiz();
  try {
    await tablolar();
    const sql = db(), govde = await request.json();
    if (govde?.veri && typeof govde.veri === "object") {
      const veri = Object.fromEntries(["ekmek", "koli", "et", "aile", "gonullu", "kurulus", "koliFiyat"].map(k => [k, kisalt(govde.veri[k], 30)]));
      await sql`insert into fabrika_ayar(anahtar, deger) values('veri', ${sql.json(veri)}) on conflict(anahtar) do update set deger = excluded.deger, guncellendi = now()`;
      return NextResponse.json({ ok: true });
    }
    if (govde?.video) {
      const v = govde.video, vid = Number(v.id);
      if (!Number.isSafeInteger(vid) || vid <= 0 || !kisalt(v.ad, 1)) return NextResponse.json({ error: "Geçersiz video." }, { status: 400 });
      const icerik = { g: adet(v.g) ?? 0, ad: kisalt(v.ad, 120), tur: kisalt(v.tur, 40), cekim: kisalt(v.cekim, 20), reklam: v.reklam === true, tarih: /^\d{4}-\d{2}-\d{2}$/.test(String(v.tarih)) ? String(v.tarih) : "", izlenme: adet(v.izlenme), begeni: adet(v.begeni), yorum: adet(v.yorum), paylasim: adet(v.paylasim), kaydetme: adet(v.kaydetme) };
      await sql`insert into fabrika_video(id, icerik) values(${vid}, ${sql.json(icerik)}) on conflict(id) do update set icerik = excluded.icerik, guncellendi = now()`;
      return NextResponse.json({ ok: true });
    }
    if (govde?.hafta) {
      const h = govde.hafta, hid = Number(h.id);
      if (!Number.isSafeInteger(hid) || hid < 20260101 || hid > 21001231 || !Array.isArray(h.slots) || h.slots.length > 8) return NextResponse.json({ error: "Geçersiz hafta." }, { status: 400 });
      const icerik = { g: adet(h.g) ?? 0, takipci: adet(h.takipci), slots: h.slots };
      if (JSON.stringify(icerik).length > 200000) return NextResponse.json({ error: "Hafta kaydı çok büyük." }, { status: 413 });
      await sql`insert into fabrika_hafta(id, icerik) values(${hid}, ${sql.json(icerik)}) on conflict(id) do update set icerik = excluded.icerik, guncellendi = now()`;
      return NextResponse.json({ ok: true });
    }
    const k = govde?.kayit, id = Number(k?.id);
    if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Geçersiz kayıt." }, { status: 400 });
    const icerik = { baslik: kisalt(k.baslik, 300), tur: kisalt(k.tur, 200), metin: kisalt(k.metin, 30000), cekildi: k.cekildi === true, vt: kisalt(k.vt, 40) };
    await sql`insert into fabrika_kayit(id, icerik) values(${id}, ${sql.json(icerik)}) on conflict(id) do update set icerik = excluded.icerik, guncellendi = now()`;
    return NextResponse.json({ ok: true });
  } catch (error) { return hata(error); }
}

export async function DELETE(request: Request) {
  if (!(await yoneticiMi())) return yetkisiz();
  const aranan = new URL(request.url).searchParams, video = aranan.has("video");
  const id = Number(aranan.get(video ? "video" : "id"));
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Geçersiz kayıt." }, { status: 400 });
  try {
    await tablolar();
    if (video) await db()`update fabrika_video set silindi = true, guncellendi = now() where id = ${id}`;
    else await db()`update fabrika_kayit set silindi = true, guncellendi = now() where id = ${id}`;
    return NextResponse.json({ ok: true });
  }
  catch (error) { return hata(error); }
}
