import OpenAI from "openai";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 300;

type Mode = "chat" | "dist" | "fun" | "viral" | "emanet" | "etkinlik" | "kombin" | "roportaj" | "ramazan" | "trend";
type Generated = {
  title: string; hook: string; concept: string; duration: string;
  timeline: string[]; script: string[]; shots: string[]; overlays: string[];
  cta: string; caption: string; hashtags: string[]; music: string; note: string; metric: string;
  viralScore: { total: number; hook: number; retention: number; shareability: number; originality: number; audienceFit: number; reasoning: string; improvements: string[] };
  trendInsights: string[];
  trendSources: { title: string; url: string }[];
};

const stationNames: Record<Mode, string> = {
  chat: "Sohbet İçeriği / Başkanım Bir Sorum Var",
  dist: "Dağıtım İçeriği",
  fun: "Eğlenceli İçerik",
  viral: "Viral Format",
  emanet: "Emanet / Şeffaflık",
  etkinlik: "Etkinlik Fabrikası",
  kombin: "6 Günlük Kampanya Paketi",
  roportaj: "Röportaj Fabrikası",
  ramazan: "Ramazan Fabrikası",
  trend: "Trend Radarı"
};

const stationBriefs: Record<Mode, string> = {
  chat: "İki kişilik gerçekçi sohbet yaz. Sunucu sorusu, başkanın konuya özel ilk cevabı, cevaptaki bir ayrıntıyı açan takip sorusu, ikinci ve farklı başkan cevabı, gerekirse kısa itiraz/derinleştirme ve güçlü kapanış üret. Başkan cevapları genel geçer slogan olmasın; somut örnek, gerekçe ve insani dil içersin. Derneğin yapmadığı bir işlemi yapıyormuş gibi yazma; bilinmeyen süreçlerde [DERNEKTEN TEYİT] notu koy.",
  dist: "Dağıtım videosunu belgesel gibi kurgula. Açılışta merak, hazırlık, kontrol, gönüllü emeği, teslimatın mahremiyeti ve doğrulanmış sonuç olsun. Görüntüde gerçekten çekilebilecek eylemler yaz; yapılmamış dağıtımı olmuş gibi anlatma.",
  fun: "Yoksulluk, çocuklar veya yardım alan kişiler üzerinden asla mizah kurma. Mizahı yalnızca gönüllü ekibin zararsız kamera arkası durumlarından üret. Net bir kurulum, beklenmedik dönüş ve punchline içeren oynanabilir diyalog yaz.",
  viral: "Trend taklidi değil, dernek misyonuna uygun özgün ve izlenebilir bir format üret. İlk saniyede güçlü hook, görsel anlatım, ritim değişimi ve paylaşılabilir final tasarla. Gerçek trend olduğunu doğrulamadan trend iddiasında bulunma.",
  emanet: "Bağış ve destek yolculuğunu kayıt, teyit, planlama, temin ve teslim adımları üzerinden anlat. Gerçek olmayan tutar, belge, tarih veya sonuç uydurma; eksik doğrulama gereken yere [TEYİT GEREKİYOR] yaz.",
  etkinlik: "Uygulanabilir etkinlik fikri oluştur. Amaç, hedef kitle, hazırlık, izin/güvenlik, görev dağılımı, etkinlik akışı, çekim planı ve etkinlik sonrası ölçüm üret. Planlanan etkinliği gerçekleşmiş gibi sunma.",
  kombin: "Tek bir gerçek çalışma etrafında altı farklı gün için birbirini tekrar etmeyen içerik serisi tasarla. Duyuru, merak, hazırlık, insan hikâyesi/sohbet, saha ve sonuç aşamalarını birbirinden ayır. Doğrulanmamış tarih veya rakam ekleme.",
  roportaj: "Katılımcı izinlerini gözeten doğal sokak/gönüllü/bağışçı röportajı tasarla. Farklı kişilerden gerçekten farklı cevaplar alınmasını sağlayacak açık uçlu sorular yaz; katılımcı cevaplarını önceden uydurma, örnek cevap gerekiyorsa örnek olduğunu belirt.",
  ramazan: "Ramazan ve bayram için saygılı, sıcak, sahada çekilebilir bir içerik üret: koli, pide, iftar, otogar, hastane ve şoförlere kumanya, bayramlık. Dini hüküm verme; planlananı olmuş gibi anlatma.",
  trend: "Güncel bir kısa video akımını web araştırmasıyla bul, nasıl işlediğini concept alanında bir cümleyle söyle ve derneğe uyarla. Lisanslı müzik şart olmasın."
};

const required = ["title","hook","concept","duration","timeline","script","shots","overlays","cta","caption","hashtags","music","note","metric","viralScore","trendInsights","trendSources"] as const;
function cleanString(value: unknown, fallback = "") {
  return typeof value === "string" ? value.trim().slice(0, 4000) : fallback;
}
function cleanList(value: unknown, fallback: string[], max = 12) {
  if (!Array.isArray(value)) return fallback;
  return value.filter((x): x is string => typeof x === "string").map(x => x.trim()).filter(Boolean).slice(0, max);
}
function boundedScore(value: unknown, max: number) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n))) : 0;
}
function parseOutput(raw: string): Generated {
  const text = raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(text); }
  catch {
    const start = text.indexOf("{"), end = text.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("Model geçerli JSON üretmedi. Yeniden deneyin.");
    parsed = JSON.parse(text.slice(start, end + 1));
  }
  for (const key of required) if (!(key in parsed)) throw new Error("Üretim yanıtında eksik alan var: " + key);
  const textFields = ["title", "hook", "concept", "cta", "caption"];
  for (const key of textFields) if (typeof parsed[key] !== "string" || !(parsed[key] as string).trim()) throw new Error("Yapay zekâ boş içerik döndürdü (" + key + "). Lütfen yeniden deneyin; sorun sürerse OpenAI API anahtarı ve model erişimini kontrol edin.");
  for (const key of ["timeline", "script", "shots"]) if (!Array.isArray(parsed[key]) || !(parsed[key] as unknown[]).some(x => typeof x === "string" && x.trim())) throw new Error("Yapay zekâ içerik planını eksik döndürdü (" + key + "). Lütfen yeniden deneyin.");
  return {
    title: cleanString(parsed.title, "Yeni içerik"),
    hook: cleanString(parsed.hook),
    concept: cleanString(parsed.concept),
    duration: cleanString(parsed.duration, "30–45 saniye"),
    timeline: cleanList(parsed.timeline, ["Açılış", "Gelişme", "Kapanış"]),
    script: cleanList(parsed.script, ["Senaryo yeniden üretilmeli."], 24),
    shots: cleanList(parsed.shots, ["Ana çekim planı"]),
    overlays: cleanList(parsed.overlays, []),
    cta: cleanString(parsed.cta),
    caption: cleanString(parsed.caption),
    hashtags: cleanList(parsed.hashtags, ["#Mersin", "#dayanışma", "#iyilik"], 15),
    music: cleanString(parsed.music, "Doğal ortam sesi ve sade enstrümantal"),
    note: cleanString(parsed.note),
    metric: cleanString(parsed.metric, "İzlenme süresi · paylaşım · kaydetme"),
    viralScore: {
      total: boundedScore((parsed.viralScore as Record<string, unknown>)?.total, 100),
      hook: boundedScore((parsed.viralScore as Record<string, unknown>)?.hook, 20),
      retention: boundedScore((parsed.viralScore as Record<string, unknown>)?.retention, 25),
      shareability: boundedScore((parsed.viralScore as Record<string, unknown>)?.shareability, 20),
      originality: boundedScore((parsed.viralScore as Record<string, unknown>)?.originality, 20),
      audienceFit: boundedScore((parsed.viralScore as Record<string, unknown>)?.audienceFit, 15),
      reasoning: cleanString((parsed.viralScore as Record<string, unknown>)?.reasoning),
      improvements: cleanList((parsed.viralScore as Record<string, unknown>)?.improvements, [], 6)
    },
    trendInsights: cleanList(parsed.trendInsights, [], 6),
    trendSources: Array.isArray(parsed.trendSources)
      ? parsed.trendSources.filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
          .map(x => ({ title: cleanString(x.title, "Kaynak"), url: cleanString(x.url) }))
          .filter(x => /^https:\/\//i.test(x.url)).slice(0, 6)
      : []
  };
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host");
    if (origin && host && new URL(origin).host !== host) {
      return NextResponse.json({ error: "Geçersiz istek kaynağı." }, { status: 403 });
    }
    // Her üretim ücretli: yalnızca yönetici kullanabilir.
    try { await requireAdmin(); } catch { return NextResponse.json({ error: "Yapay zekâ için yönetici girişi gerekiyor." }, { status: 401 }); }
    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.OPENAI_GENERATION_MODEL || process.env.OPENAI_ANALYSIS_MODEL;
    if (!apiKey) return NextResponse.json({ error: "Yapay zekâ henüz etkinleştirilmedi. Vercel'e OPENAI_API_KEY eklenmeli." }, { status: 503 });
    if (!model) return NextResponse.json({ error: "Vercel'e geçerli bir OPENAI_GENERATION_MODEL eklenmeli." }, { status: 503 });

    const body = await request.json();
    const mode = body?.mode as Mode;
    if (!(mode in stationNames)) return NextResponse.json({ error: "Geçersiz istasyon." }, { status: 400 });
    const brief = typeof body.brief === "string" ? body.brief.trim().slice(0, 1200) : "";
    const sub = typeof body.sub === "string" ? body.sub.trim().slice(0, 100) : "";
    const previousTitles = Array.isArray(body.previousTitles)
      ? body.previousTitles.filter((x: unknown) => typeof x === "string").slice(0, 12)
      : [];
    let performanceRows = Array.isArray(body.performanceRows)
      ? body.performanceRows.slice(0, 100)
      : [];
    let facts: unknown = null;
    try {
      const sql = db();
      const arsiv = await sql`
        select c.content_type, left(c.caption, 160) as caption, m.views, m.likes, m.comments, m.shares, m.saves
        from content_items c join lateral (select * from content_metric_snapshots s where s.content_item_id = c.id order by s.captured_at desc limit 1) m on true
        order by coalesce(m.shares, 0) + coalesce(m.comments, 0) desc limit 15`;
      performanceRows = [...performanceRows, ...arsiv];
    } catch (error) { console.error("performans verisi", error); }
    try { facts = (await db()`select deger from fabrika_ayar where anahtar = 'veri'`)[0]?.deger ?? null; } catch { /* tablo henüz yok */ }

    const system = [
      "Sen Dilara Ceylan Yardım Derneği'nin kıdemli yaratıcı yönetmeni, senaryo yazarı ve sosyal medya stratejistisin.",
      "Türkçe, doğal, sahada çekilebilir, özgün ve klişeden uzak içerik üret.",
      "Dernek Mersin'de yetim çocuklara ve ihtiyaç sahibi ailelere destek olur. Kurumsal anlatım saygın, samimi, güven veren ve insan onurunu koruyan bir dil kullanır.",
      "Yardım alan kişileri acındırma, teşhir etme veya içerik malzemesine dönüştürme. Çocukların yüzü, kimliği, okulu, adresi ve hassas bilgileri gösterilmesin.",
      "Derneğin yapmadığı faaliyeti, gerçekleşmemiş etkinliği, bağış miktarını, aile hikâyesini, istatistiği veya sonucu asla uydurma. Bilgi eksikse [DERNEKTEN TEYİT] şeklinde işaretle.",
      "Önceki içerik başlıklarını tekrar etme; aynı açıyı, diyalog kalıbını, cümleleri veya finali kopyalama. Her üretimde yeni yaratıcı yaklaşım seç.",
      "Sadece başlıkları değiştirme. Script, timeline, shots, overlays, caption ve CTA aynı fikri tutarlı biçimde taşısın.",
      "Amaç yalnızca içerik doldurmak değil: ilk saniyede durduran, izlenmeye devam ettiren, paylaşılma/kaydedilme nedeni olan, derneğin gerçek kimliğine uyan özgün kısa video tasarlamak.",
      "Her üretimden önce erişilebilir güncel kısa video formatlarını ve STK/yardım alanındaki anlatım örneklerini web üzerinden araştır. Araştırmayı Instagram/TikTok/YouTube'un özel algoritmasına veya canlı trend paneline erişimin varmış gibi sunma; yalnızca kamuya açık kaynaklardan çıkarım yap.",
      "Araştırmadan çıkan formatı kopyalama. Mekaniğini çöz ve Dilara Ceylan Yardım Derneği'nin gerçek faaliyetlerine özgün biçimde uyarla. Kaynak göstermeden 'şu an trend' veya doğrulanmamış izlenme sayısı iddia etme.",
      "Viral potansiyel puanı gerçek izlenme tahmini veya başarı garantisi değildir. 100 üzerinden editoryal değerlendirmedir: hook 20, retention 25, shareability 20, originality 20, audienceFit 15. Puanı gerekçelendir; zayıf alanları iyileştirme maddeleriyle açıkla.",
      "İçerik klişe, genel geçer, bağış dilenciliği gibi veya duyguyu sömüren bir yaklaşım olmasın. İnsan onurunu, çocuk mahremiyetini ve doğrulanmış bilgi ilkesini koru.",
      "Her üretim önceki başlıklardan, senaryolardan ve fikir açılarından belirgin biçimde farklı olsun. Sadece kelimeleri değiştirerek tekrar üretme.",
      "Sohbetlerde doğal, ritimli, en az iki özgün başkan cevabı ve derinleştirici takip sorusu; dağıtımda sahada gerçekten çekilebilecek görüntüler; eğlencede zararsız ekip mizahı üret.",
      "Yanıtı yalnızca geçerli JSON olarak ver. Markdown çiti, açıklama veya JSON dışında metin ekleme.",
      "JSON şeması: {title:string,hook:string,concept:string,duration:string,timeline:string[],script:string[],shots:string[],overlays:string[],cta:string,caption:string,hashtags:string[],music:string,note:string,metric:string,viralScore:{total:number,hook:number,retention:number,shareability:number,originality:number,audienceFit:number,reasoning:string,improvements:string[]},trendInsights:string[],trendSources:{title:string,url:string}[]}."
    ].join("\n");

    const user = {
      station: stationNames[mode],
      stationSpecificCreativeRules: stationBriefs[mode],
      selectedSubtopic: sub || null,
      userBrief: brief || null,
      avoidRepeatingTheseRecentTitles: previousTitles,
      optionalPerformanceContext: performanceRows,
      verifiedFacts: facts,
      onCamera: "Kamera önünde iki kişi var: Mehmet (sosyal medya, şoför, dağıtım) ve dernek başkanı. Mehmet başkana 'Hacı Abi' der, abi kardeş gibi samimiler. Replikleri 'Mehmet: ...' ve 'Hacı Abi: ...' biçiminde yaz. Başkanın yaşanmış cevabını uydurma.",
      instructions: [
        "Her alanı bu üretime özel doldur; genel geçer placeholder kullanma.",
        "Süre ve sahne zamanları birbiriyle tutarlı olsun.",
        "Senaryo satırları doğrudan çekimde söylenebilecek veya uygulanabilecek kadar somut olsun.",
        "Sohbet istasyonunda Başkanın en az iki ayrı, konuya özgü cevabı ve sunucunun en az bir derinleştirici takip sorusu bulunsun.",
        "Röportaj istasyonunda katılımcıların gerçek cevaplarını uydurma; soru ve kurgu planı ver.",
        "Kampanya istasyonunda altı günün her biri farklı bir anlatı işlevine sahip olsun.",
        "Performans satırında reklamli true ise o izlenme satın alınmıştır; neyin tuttuğuna kanıt sayma.",
        "Performans verisi verilmişse önce en iyi performanslı içeriklerin konu, açılış, format ve paylaşım/kaydetme örüntülerini çıkar; bunları kopyalama, yeni bir yaratıcı açıya dönüştür. Veri olmayan sonuç iddia etme.",
        "Her içerik için ilk 1-2 saniyede görsel veya sözlü bir merak unsuru, orta bölümde ritim/merak yenilemesi ve finalde doğal bir paylaşma/yorum/kaydetme nedeni tasarla.",
        "Senaryo gerçekten çekilebilir olmalı; sahte aile hikâyesi, sahte diyalog belgeseli, doğrulanmamış rakam veya gerçekleşmemiş faaliyet üretme.",
        "Trend kaynakları yalnızca gerçekten web araştırmasında görülen kamuya açık sayfalar olmalı; kaynak bulunamazsa trendSources boş dizi olsun ve bunu trendInsights içinde dürüstçe belirt.",
        "Üretimden önce kendi taslağını sessizce eleştir: ilk saniye yeterince güçlü mü, izleyici neden kalır, neden paylaşır, fikir gerçekten yeni mi? Zayıfsa düzelt ve yalnızca geliştirilmiş son sürümü döndür."
      ]
    };

    const client = new OpenAI({ apiKey });
    const apiRequest = {
      model,
      store: false,
      max_output_tokens: 12000,
      input: [
        { role: "system" as const, content: system },
        { role: "user" as const, content: JSON.stringify(user) }
      ]
    };
    let response;
    let liveTrendResearch = false;
    if (process.env.OPENAI_LIVE_TREND_RESEARCH !== "false") {
      try {
        response = await client.responses.create({
          ...apiRequest,
          tools: [{ type: "web_search", search_context_size: "medium" }],
          tool_choice: "required"
        });
        liveTrendResearch = response.output.some((item: { type?: string }) => item.type === "web_search_call");
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (!/web_search|tool.*not supported|does not support.*tool|unsupported.*tool/i.test(message)) throw error;
        response = await client.responses.create(apiRequest);
      }
    } else {
      response = await client.responses.create(apiRequest);
    }
    if (response.status === "incomplete" && !response.output_text) throw new Error("Yapay zekâ yanıtı yarım kaldı. Bir kez daha dene.");
    const generated = parseOutput(response.output_text || "");
    const citations = (response.output as unknown as Array<{ type?: string; content?: Array<{ annotations?: Array<{ type?: string; title?: string; url?: string }> }> }>)
      .flatMap(item => item.content || [])
      .flatMap(part => part.annotations || [])
      .filter(a => a.type === "url_citation" && typeof a.url === "string" && /^https:\/\//i.test(a.url))
      .map(a => ({ title: a.title || "Trend araştırma kaynağı", url: a.url! }))
      .filter((item, index, all) => all.findIndex(x => x.url === item.url) === index)
      .slice(0, 6);
    return NextResponse.json({
      ...generated,
      trendSources: citations.length ? citations : generated.trendSources,
      liveTrendResearch,
      provider: "openai",
      model
    });
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : "Yapay zekâ üretimi başarısız.";
    const invalidKey = /incorrect api key|invalid api key|authentication_error/i.test(rawMessage);
    const quotaIssue = /insufficient_quota|billing hard limit|quota exceeded/i.test(rawMessage);
    const message = invalidKey
      ? "OpenAI API anahtarı geçersiz. Vercel Production ve Preview ortamlarında OPENAI_API_KEY değişkenini güncelleyin."
      : quotaIssue
        ? "OpenAI kullanım kotası veya faturalandırma sınırına ulaşıldı. OpenAI hesabının kullanım ve faturalandırma ayarlarını kontrol edin."
        : rawMessage.slice(0, 500);
    return NextResponse.json({ error: message }, { status: invalidKey || quotaIssue ? 503 : 500 });
  }
}
