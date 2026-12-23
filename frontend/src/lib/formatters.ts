import type { AnomalyItem, FleetCommandVehicle, FuelType } from '../api/types';

export function formatNumberTR(value: number | null | undefined, fractionDigits = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value);
}

export function formatCurrencyTR(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: 'TRY',
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatIntegerTR(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return new Intl.NumberFormat('tr-TR', {
    maximumFractionDigits: 0,
  }).format(value);
}

/**
 * ISO tarih veya zaman damgasını tutarlı Türkçe biçime (GG.AA.YYYY veya GG.AA.YYYY SS:dd) çevirir.
 */
export function formatDateTR(raw: unknown, includeTime = false): string {
  if (raw === null || raw === undefined) return '—';
  const str = String(raw).trim();
  if (!str) return '—';

  const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (isoDateOnly) {
    return `${isoDateOnly[3]}.${isoDateOnly[2]}.${isoDateOnly[1]}`;
  }

  const isoDateTime = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/.exec(str);
  if (isoDateTime) {
    const base = `${isoDateTime[3]}.${isoDateTime[2]}.${isoDateTime[1]}`;
    return includeTime ? `${base} ${isoDateTime[4]}:${isoDateTime[5]}` : base;
  }

  return str;
}

export function severityBadgeClass(severity: string): string {
  switch (severity) {
    case 'CRITICAL':
      return 'badge-critical';
    case 'HIGH':
      return 'badge-warning';
    case 'MEDIUM':
      return 'badge-cng';
    default:
      return 'surface-subtle text-[var(--text-secondary)]';
  }
}

export function severityLabelTR(severity: string): string {
  switch (severity) {
    case 'CRITICAL':
      return 'KRİTİK';
    case 'HIGH':
      return 'YÜKSEK';
    case 'MEDIUM':
      return 'ORTA';
    case 'LOW':
      return 'DÜŞÜK';
    default:
      return severity;
  }
}

export function inspectionPriorityLabelTR(severity: string): string {
  switch (severity) {
    case 'CRITICAL':
      return 'Öncelikli inceleme';
    case 'HIGH':
      return 'Yüksek öncelik';
    case 'MEDIUM':
      return 'İzleme önerisi';
    default:
      return 'Düşük öncelik';
  }
}

/**
 * Detaylı İnceleme (teknik katman) içinde gösterilen matematiksel model adları.
 */
export function ruleLabelTR(rule: string): string {
  const map: Record<string, string> = {
    SPC_3SIGMA_BREACH: 'Shewhart 3σ Sıçrama',
    EWMA_CREEPING_DRIFT: 'EWMA Sinsi Artış',
    CUSUM_PERSISTENT_SHIFT: 'CUSUM Kalıcı Kayma',
    ROBUST_MAD_OUTLIER: 'Robust MAD Uç Değer',
    CHRONIC_PEER_OUTLIER: 'Aynı Model Emsal Kıyaslaması',
    POISSON_RAPID_REFUEL: 'Poisson Kısa Süre Dolum',
    NIGHT_OUT_OF_HOURS_REFUEL: 'Gece 00-05 Dolumu',
    EWMA_FREQUENCY_DRIFT: 'EWMA Sıklık Artışı',
    TANK_CAPACITY_OVERFILL: 'Fiziksel Depo Zarfı Aşımı',
    STATION_EXCESS_VOLUME: 'Yüksek Hacim (Arşiv Kuralı)',
    ISOLATION_FOREST_OUTLIER: 'Isolation Forest AI',
  };
  return map[rule] ?? rule;
}

/**
 * Detaya girmeden önce kartlarda ve özet tablolarda herkesin tek bakışta anlayacağı sade etiketler (jargonsuz).
 */
export function ruleHumanBadgeTR(rule: string): string {
  const map: Record<string, string> = {
    SPC_3SIGMA_BREACH: 'Ani Yüksek Tüketim',
    EWMA_CREEPING_DRIFT: 'Kademeli Tüketim Artışı',
    CUSUM_PERSISTENT_SHIFT: 'Sürekli Fazla Sarfiyat',
    ROBUST_MAD_OUTLIER: 'Normal Üstü Tüketim',
    CHRONIC_PEER_OUTLIER: 'Model Üstü Kronik Tüketim',
    POISSON_RAPID_REFUEL: 'Kısa Aralıkla Dolum',
    NIGHT_OUT_OF_HOURS_REFUEL: 'Gece Saatinde Dolum',
    EWMA_FREQUENCY_DRIFT: 'Sıklaşan Dolum Aralığı',
    TANK_CAPACITY_OVERFILL: 'Depo Kapasitesi Aşımı',
    STATION_EXCESS_VOLUME: 'Yüksek Hacimli Dolum',
    ISOLATION_FOREST_OUTLIER: 'Mesafe / Miktar Uyumsuzluğu',
  };
  return map[rule] ?? 'Olağan Dışı Dolum';
}

export function rulePlainDescriptionTR(rule: string): string {
  const desc: Record<string, string> = {
    SPC_3SIGMA_BREACH:
      'Gidilen mesafeye kıyasla tek dolumda aracın kendi geçmiş ortalamasının çok üzerine çıkan (3σ) ani yakıt sıçraması.',
    EWMA_CREEPING_DRIFT:
      'Tek seferde göze çarpmayan ancak son dolumlarda kademeli olarak yükselen tüketim eğilimi.',
    CUSUM_PERSISTENT_SHIFT:
      'Küçük fazlalıkların üst üste birikerek kalıcı yüksek yakıt sarfiyatına dönüştüğünü gösterir.',
    ROBUST_MAD_OUTLIER:
      'Uç değerlerden etkilenmeyen medyan testine göre aracın ve emsal filonun olağan tüketiminden sert kopuş.',
    CHRONIC_PEER_OUTLIER:
      'Kendi geçmişi sabit yüksek kaldığı için tekil grafikte gizlenebilen, ancak aynı model emsallerinden sürekli fazla yakan araç sinyali.',
    POISSON_RAPID_REFUEL:
      'Bir otobüsün deposunu normal seferde bitiremeyeceği kadar kısa sürede yeniden yüksek miktarda yakıt alması.',
    NIGHT_OUT_OF_HOURS_REFUEL:
      '00:00–05:00 standart sefer ve mesai saatleri dışında gerçekleşen pompa dolum işlemi.',
    EWMA_FREQUENCY_DRIFT:
      'Aracın kendi geçmiş düzenine kıyasla istasyona giriş sıklığının ve saatlik yakıt çekiş hızının artması.',
    TANK_CAPACITY_OVERFILL:
      'Tek fişte veya 60 dakika içinde aracın kendi fiziksel depo kapasitesini aşan miktarda motorin kaydı.',
    STATION_EXCESS_VOLUME:
      'Aracın kendi olağan dolum düzeninin üzerinde yüksek hacimli alım kaydı.',
    ISOLATION_FOREST_OUTLIER:
      'Yapay zekâ karar ağaçlarının mesafe, süre ve miktar kombinasyonunu olağan filo davranışından ayırması.',
  };
  return desc[rule] ?? 'Olağan tüketim düzeninden sapma sinyali.';
}

export interface EnvironmentalContextInfo {
  plainSummaryBullets: string[];
  naturalFactors: string[];
  shortNaturalHint: string;
  missingDataCaveat: string;
}

/**
 * Algoritma kodlarını jargonsuz saha gerekçelerine çevirir ve veri kapsamını açıklar.
 */
export function buildEnvironmentalContextTR(
  fuelType: FuelType,
  rules: string[]
): EnvironmentalContextInfo {
  const rset = new Set(rules);
  const plainSummaryBullets: string[] = [];
  const naturalFactors: string[] = [];

  if (fuelType === 'CNG') {
    if (rset.has('CHRONIC_PEER_OUTLIER')) {
      plainSummaryBullets.push(
        'Aynı marka ve modeldeki emsal otobüslerle kıyaslandığında dönem boyunca sürekli daha yüksek yakıt tüketimi (m³/100 km) saptandı.'
      );
    }
    if (rset.has('SPC_3SIGMA_BREACH') || rset.has('ROBUST_MAD_OUTLIER')) {
      plainSummaryBullets.push(
        'Gidilen kilometreye kıyasla tek seferde aracın kendi normalinin belirgin üzerinde yakıt alındı (ani yüksek tüketim).'
      );
      naturalFactors.push(
        'İstasyonlar arası CNG pompa dolum basıncı (bar) farkı veya bir önceki ikmalde deponun yarım kalıp sonraki dolumda tam doldurulması tek seferlik yüksek tüketim üretebilir.'
      );
    }
    if (rset.has('EWMA_CREEPING_DRIFT') || rset.has('CUSUM_PERSISTENT_SHIFT')) {
      plainSummaryBullets.push(
        'Son dolumlarda yakıt sarfiyatı tek seferlik değil, kademeli ve sürekli biçimde yukarı yönlü arttı.'
      );
    }
    if (rset.has('ISOLATION_FOREST_OUTLIER') && plainSummaryBullets.length === 0) {
      plainSummaryBullets.push(
        'Alınan gaz miktarı ile kat edilen kilometre arasındaki oran aracın olağan düzeniyle uyuşmuyor.'
      );
    }

    naturalFactors.push(
      'Kilometre sayacında hatalı okuma, sayaç sıfırlaması veya eksik KM gününün sonraki güne devretmesi ölçümü etkileyebilir.',
      'Olağan çalışma şartlarında sapma sürüyorsa aracı gaz sızdırmazlık, enjektör ve regülatör kontrolüne yönlendirin.'
    );

    return {
      plainSummaryBullets,
      naturalFactors,
      shortNaturalHint:
        'Ölçülen tüketim aracın referans m³/100 km dağılımının üzerindedir; pompa fişi ve kilometre sayacıyla birlikte doğrulanmalıdır.',
      missingDataCaveat:
        'Veri Kapsamı Notu: Mevcut kayıtlar yalnızca yakıt hacmi (m³), tarih-saat ve kilometre sayacı bilgilerini içerir.',
    };
  }

  if (rset.has('TANK_CAPACITY_OVERFILL')) {
    plainSummaryBullets.push(
      'Tek fişte veya 60 dakika içinde aracın kendi fiziksel depo kapasitesini aşan miktarda motorin kaydedildi.'
    );
    naturalFactors.push(
      'Araç kartının başka bir araca veya bidona basılıp basılmadığını ya da pompa fişi miktar hatası olup olmadığını kontrol edin.'
    );
  }
  if (rset.has('POISSON_RAPID_REFUEL')) {
    plainSummaryBullets.push(
      'Normal bir sefer süresinde deponun boşalması beklenmezken kısa süre içinde tekrar yüksek miktarda motorin alındı.'
    );
    naturalFactors.push(
      'Araç çift vardiya veya ek sefer yapmış ya da önceki dolumda deposu tam doldurulmamış olabilir.'
    );
  }
  if (rset.has('NIGHT_OUT_OF_HOURS_REFUEL')) {
    plainSummaryBullets.push(
      'Standart sefer saatleri dışında (gece 00:00–05:00 aralığında) yakıt dolumu yapıldı.'
    );
    naturalFactors.push(
      'Sabah erken çıkış hazırlığı veya gece nöbetçi görevlendirmesi amacıyla dolum yapılmış olabilir.'
    );
  }
  if (rset.has('EWMA_FREQUENCY_DRIFT') || rset.has('STATION_EXCESS_VOLUME')) {
    plainSummaryBullets.push(
      'Aracın kendi geçmiş düzenine kıyasla daha sık doluma girdiği veya saatlik yakıt çekişinin belirgin yükseldiği görüldü.'
    );
    naturalFactors.push('Dolum sıklığını araç vardiya ve ek sefer puantajıyla karşılaştırın.');
  }
  if (plainSummaryBullets.length === 0) {
    plainSummaryBullets.push(
      'Dolum zamanı, sıklığı ve alınan litre miktarı olağan istasyon düzeninden ayrışıyor.'
    );
    naturalFactors.push('Ek sefer veya vardiya değişimi kaynaklı dolum yoğunluğu olabilir.');
  }

  return {
    plainSummaryBullets,
    naturalFactors,
    shortNaturalHint:
      'Motorin kayıtlarında kilometre sayacı bulunmadığından dolum sıklığı (Δt), işlem saati ve istasyon emsalleri esas alınır.',
    missingDataCaveat:
      'Veri Kapsamı Notu: Motorin pompa fişlerinde kilometre sayacı yer almaz; alınan yakıt vardiya ve puantaj kayıtlarıyla doğrulanmalıdır.',
  };
}

/**
 * Veritabanında önceden kayıtlı teknik metinleri de özet ekranlarda sade Türkçeye dönüştürür.
 */
export function humanizeInspectionReasonTR(rawReason: string): string {
  return rawReason
    .replace(
      /5 bağımsız (tutarsızlık|denetim) algoritmasının (\d+) tanesi bu otobüste (ortak uyarı üretti|tutarsızlık saptadı)/gi,
      'Çoklu çapraz kontrolde olağan dışı yakıt tüketim/dolum düzeni görüldü'
    )
    .replace(/3σ kontrol sınırını aşan ani tüketim sıçraması/gi, 'ani yüksek yakıt tüketimi')
    .replace(
      /EWMA ve\/veya CUSUM trend testleri, tüketim artışının kalıcı biçimde yukarı kaydığını işaret etti\./gi,
      'Son dolumlarda yakıt tüketiminin kademeli ve kalıcı biçimde yükseldiği görüldü.'
    )
    .replace(
      /Isolation Forest çok boyutlu modeli, mesafe-hacim-tüketim dengesini normal filodan ayırdı/gi,
      'Alınan yakıt ile gidilen mesafe arasındaki oran olağan filo düzeninden ayrıştı'
    )
    .replace(
      /Poisson süre modeline göre bir körüklü otobüsün deposunu bitiremeyeceği kadar kısa sürede/gi,
      'Normal seferde deponun bitmesi beklenmeyecek kadar kısa aralıkla'
    );
}

export interface BenfordConformityMeta {
  labelTR: string;
  shortBadgeTR: string;
  level: 1 | 2 | 3 | 4;
  summaryTR: string;
  toneClass: string;
}

export function benfordConformityMetaTR(status: string): BenfordConformityMeta {
  switch (status) {
    case 'CLOSE_CONFORMITY':
      return {
        labelTR: 'Tam Doğal Pompa Dağılımı',
        shortBadgeTR: 'Tam Doğal Uyum',
        level: 1,
        summaryTR:
          'İlk rakam dağılımı doğal akaryakıt pompa verisiyle birebir örtüşüyor; elle müdahale izi yok.',
        toneClass: 'badge-normal',
      };
    case 'ACCEPTABLE_CONFORMITY':
      return {
        labelTR: 'Kabul Edilebilir Doğal Dağılım',
        shortBadgeTR: 'Doğal Uyumlu',
        level: 2,
        summaryTR: 'Rakam sıklıkları beklenen doğal sınırlar içinde; operasyonel açıdan güvenli.',
        toneClass: 'badge-cng',
      };
    case 'MARGINALLY_ACCEPTABLE':
      return {
        labelTR: 'Sınırda Sapma (İzleme Önerilir)',
        shortBadgeTR: 'Sınırda Uyum',
        level: 3,
        summaryTR:
          'Bazı rakamlarda hafif yığılma var; sabit litreli dolum alışkanlığı veya yuvarlama olabilir.',
        toneClass: 'badge-warning',
      };
    case 'NONCONFORMITY_SUSPICIOUS':
      return {
        labelTR: 'Yüksek Müdahale / Yapay Rakam Şüphesi',
        shortBadgeTR: 'Müdahale Şüphesi',
        level: 4,
        summaryTR:
          'Rakamların başlangıç dağılımı doğal pompa akışına uymuyor; sabit limitli çekiş veya elle fiş girişi incelenmeli.',
        toneClass: 'badge-critical',
      };
    default:
      return {
        labelTR: 'Yetersiz Veri Örneklemi',
        shortBadgeTR: 'Örneklem Az',
        level: 2,
        summaryTR:
          'Adli Benford testi için bu kapsamda henüz yeterli sayıda ikmal fişi bulunmuyor.',
        toneClass: 'surface-subtle text-[var(--text-secondary)]',
      };
  }
}

export interface DetectorMeta {
  key: string;
  shortTitle: string;
  humanTitle: string;
  subtitle: string;
}

export const CNG_DETECTORS: DetectorMeta[] = [
  {
    key: 'SPC_3SIGMA_BREACH',
    shortTitle: 'Shewhart 3σ SPC',
    humanTitle: 'Ani Yüksek Tüketim',
    subtitle: 'Yarım dolum dengeleme filtreli ani tüketim sıçramalarını yakalar',
  },
  {
    key: 'EWMA_CREEPING_DRIFT',
    shortTitle: 'EWMA Trend Filtresi',
    humanTitle: 'Kademeli Artış',
    subtitle: 'Filo mevsim dalgasından arındırılmış kademeli tüketim artışını yakalar',
  },
  {
    key: 'CUSUM_PERSISTENT_SHIFT',
    shortTitle: 'CUSUM Kümülatif',
    humanTitle: 'Sürekli Fazla Sarfiyat',
    subtitle: 'Küçük ama kalıcı pozitif tüketim kaymalarını saptar',
  },
  {
    key: 'ROBUST_MAD_OUTLIER',
    shortTitle: 'Robust MAD Z-Skoru',
    humanTitle: 'Normal Üstü Tüketim',
    subtitle: 'Medyan mutlak sapma ile olağan dışı uç değerleri bulur',
  },
  {
    key: 'CHRONIC_PEER_OUTLIER',
    shortTitle: 'Aynı Model Emsal Kıyaslaması',
    humanTitle: 'Model Üstü Kronik Tüketim',
    subtitle:
      'Kendi geçmişi sabit kalsa bile aynı model emsallerden sürekli fazla yakan araçları yakalar',
  },
  {
    key: 'ISOLATION_FOREST_OUTLIER',
    shortTitle: 'Isolation Forest + SHAP',
    humanTitle: 'Mesafe / Miktar Uyumsuzluğu',
    subtitle: 'Çok boyutlu karar ağacı ile mesafe-yakıt dengesizliğini ayırır',
  },
];

export const DIESEL_DETECTORS: DetectorMeta[] = [
  {
    key: 'TANK_CAPACITY_OVERFILL',
    shortTitle: 'Fiziksel Depo Zarfı',
    humanTitle: 'Depo Kapasitesi Aşımı',
    subtitle: 'Tek fişte veya 60 dk içinde aracın kendi depo kapasitesini aşan dolumları yakalar',
  },
  {
    key: 'POISSON_RAPID_REFUEL',
    shortTitle: 'Poisson Süre (Δt)',
    humanTitle: 'Kısa Aralıkla Dolum',
    subtitle: 'Depo bitmeden kısa sürede yapılan peş peşe dolumları yakalar',
  },
  {
    key: 'NIGHT_OUT_OF_HOURS_REFUEL',
    shortTitle: 'Gece 00:00–05:00',
    humanTitle: 'Gece Saatinde Dolum',
    subtitle: 'Standart sefer saatleri dışındaki gece ikmallerini işaretler (doğrulama sinyali)',
  },
  {
    key: 'EWMA_FREQUENCY_DRIFT',
    shortTitle: 'EWMA Sıklık Kayması',
    humanTitle: 'Sıklaşan Dolum Aralığı',
    subtitle: 'Aracın kendi geçmişine göre saatlik motorin çekiş hızındaki artışı yakalar',
  },
  {
    key: 'ISOLATION_FOREST_OUTLIER',
    shortTitle: 'Isolation Forest + SHAP',
    humanTitle: 'Süre / Miktar Uyumsuzluğu',
    subtitle: 'Aracın kendi geçmişi, süre ve saat sinyallerini birlikte değerlendirir',
  },
];

export interface AlgorithmTranslatorInfo {
  ruleKey: string;
  everydayTitleTR: string;
  technicalTitleTR: string;
  chartHowToReadTR: string;
  plainWhyRiskyTR: string;
}

/**
 * Detaylı İncele ekranında grafik ve modelleri hiç istatistik bilmeyen bir kullanıcının
 * dahi hemen yorumlayabilmesi için her algoritmayı saha diline ve grafik okuma rehberine çevirir.
 */
export function getAlgorithmTranslatorTR(rule: string): AlgorithmTranslatorInfo {
  const map: Record<string, AlgorithmTranslatorInfo> = {
    SPC_3SIGMA_BREACH: {
      ruleKey: rule,
      everydayTitleTR: 'Tek Seferde Aşırı Tüketim (Sınır Aşımı)',
      technicalTitleTR: 'Shewhart 3σ Kontrol Sınırı',
      chartHowToReadTR:
        'Grafikte tüketim noktasının kırmızı kesikli "Üst Normal Sınır" çizgisini delip pembe bölgeye fırladığı yerdir.',
      plainWhyRiskyTR:
        'Aracın kendi normal yakıt dalgalanmasıyla açıklanamayacak kadar yüksek tek seferlik gaz sarfiyatını gösterir.',
    },
    EWMA_CREEPING_DRIFT: {
      ruleKey: rule,
      everydayTitleTR: 'Son Dolumlarda Kademeli Artış',
      technicalTitleTR: 'EWMA Hareketli Eğilim Filtresi',
      chartHowToReadTR:
        'Grafikte turuncu/yeşil eğilim çizgisinin art arda yukarı tırmanarak normal ortalamadan uzaklaşmasıdır.',
      plainWhyRiskyTR:
        'Tek bir fişte patlama olmasa bile aracın son haftalarda yavaş yavaş daha fazla yakmaya başladığını (filtre/enjektör aşınması) gösterir.',
    },
    CUSUM_PERSISTENT_SHIFT: {
      ruleKey: rule,
      everydayTitleTR: 'Damla Damla Biriken Fazla Yakıt',
      technicalTitleTR: 'CUSUM Kümülatif Sapma Testi',
      chartHowToReadTR:
        'Biriken Fazla Yakıt sekmesinde çizginin sıfıra dönmeyip sürekli tırmanarak kırmızı eşiği geçmesidir.',
      plainWhyRiskyTR:
        'Her dolumdaki küçük (+2–4 m³) fazlalıkların üst üste toplanarak kalıcı yakıt kaybına dönüştüğünü kanıtlar.',
    },
    ROBUST_MAD_OUTLIER: {
      ruleKey: rule,
      everydayTitleTR: 'Olağan Dışı Uç Sarfiyat',
      technicalTitleTR: 'Robust MAD Uç Değer Testi',
      chartHowToReadTR:
        'Grafikte aracın alışılmış tüketim bandından sert biçimde kopan kırmızı işaretli uç noktadır.',
      plainWhyRiskyTR:
        'Geçmişteki diğer hatalardan etkilenmeyen medyan hesabına göre bu dolumun olağan sınırların çok dışında kaldığını gösterir.',
    },
    CHRONIC_PEER_OUTLIER: {
      ruleKey: rule,
      everydayTitleTR: 'Aynı Model Emsallerden Sürekli Fazla Tüketim',
      technicalTitleTR: 'Empirik Bayes Model Kohort Kıyaslaması',
      chartHowToReadTR:
        'Araç kendi içinde sabit görünse bile tüm dönem boyunca aynı marka/model diğer otobüslerin ortalamasından %18+ yukarıda seyreder.',
      plainWhyRiskyTR:
        'Aracın baştan beri devam eden kalıcı bir enjektör/regülatör veya mekanik verim kaybı yaşıyor olabileceğini gösterir.',
    },
    POISSON_RAPID_REFUEL: {
      ruleKey: rule,
      everydayTitleTR: 'Depo Bitmeden Kısa Sürede Tekrar Dolum',
      technicalTitleTR: 'Poisson Dolum Aralığı (Δt) Modeli',
      chartHowToReadTR:
        'Dolum Aralığı grafiğinde çubuğun kırmızı "Minimum Güvenli Süre (6 saat)" çizgisinin altında kalmasıdır (kısa kırmızı çubuk = erken dolum!).',
      plainWhyRiskyTR:
        'Bir otobüsün deposunu normal seferde bitiremeyeceği kadar kısa sürede yeniden yüksek miktarda yakıt alındığını gösterir.',
    },
    NIGHT_OUT_OF_HOURS_REFUEL: {
      ruleKey: rule,
      everydayTitleTR: 'Gece Sefer Dışı Saatte Dolum',
      technicalTitleTR: '00:00–05:00 Mesai Dışı İzolatörü',
      chartHowToReadTR:
        'Zaman serisinde ve 24 saatlik ısı haritasında 00:00–05:00 gece kuşağına düşen işaretli kayıttır.',
      plainWhyRiskyTR:
        'Standart hat seferlerinin olmadığı gece saatlerinde yapılan dolumun sabah hazırlık/nöbet emriyle doğrulanması gerektiğini belirtir.',
    },
    EWMA_FREQUENCY_DRIFT: {
      ruleKey: rule,
      everydayTitleTR: 'Sıklaşan İstasyona Giriş Düzeni',
      technicalTitleTR: 'EWMA Saatlik Çekiş Yoğunluğu',
      chartHowToReadTR:
        'Aracın kendi geçmişine göre dolum aralıklarının kısalıp saat başına düşen ortalama litre çekiş eğrisinin yükselmesidir.',
      plainWhyRiskyTR:
        'Aracın geçmişine kıyasla istasyona daha sık girmeye ve daha yoğun yakıt çekmeye başladığını gösterir.',
    },
    TANK_CAPACITY_OVERFILL: {
      ruleKey: rule,
      everydayTitleTR: 'Fiziksel Depo Kapasitesi Aşımı',
      technicalTitleTR: 'Tekil / 60 dk Fiziksel Depo Zarfı Testi',
      chartHowToReadTR:
        'Alınan Litre grafiğinde çubuğun bu aracın kendi fiziksel depo üst sınırını tek fişte veya 60 dakikada aşmasıdır.',
      plainWhyRiskyTR:
        'Bir otobüsün kendi depo hacminden fazla yakıt alması fiziksel olarak mümkün değildir; başka araca/bidona dolum veya fiş hatası riski taşır.',
    },
    STATION_EXCESS_VOLUME: {
      ruleKey: rule,
      everydayTitleTR: 'Olağan Dışı Yüksek Hacimli Dolum',
      technicalTitleTR: 'Tarihsel Hacim Sapması',
      chartHowToReadTR:
        'Alınan Litre grafiğinde olağan dolum seviyesinin belirgin üzerine çıkan çubuktur.',
      plainWhyRiskyTR:
        'Aracın tek seferde normal dolum düzeninin üzerinde yüksek hacimde yakıt çektiğini gösterir.',
    },
    ISOLATION_FOREST_OUTLIER: {
      ruleKey: rule,
      everydayTitleTR: 'Mesafe, Süre ve Miktar Uyumsuzluğu',
      technicalTitleTR: 'Isolation Forest Çok Boyutlu Karar Ağacı',
      chartHowToReadTR:
        'Etki Terazisinde hangi ölçümün (mesafe, süre veya miktar) bu kaydı normal filodan ayırdığını yüzdesel olarak gösterir.',
      plainWhyRiskyTR:
        'Alınan yakıt miktarı ile gidilen kilometre veya geçen süre arasındaki dengenin filo geneline uymadığını belirtir.',
    },
  };

  return (
    map[rule] ?? {
      ruleKey: rule,
      everydayTitleTR: 'Olağan Dışı Dolum Sinyali',
      technicalTitleTR: rule,
      chartHowToReadTR: 'Grafikte kırmızı/turuncu ile vurgulanan sınır dışı dolum noktasıdır.',
      plainWhyRiskyTR: 'Aracın olağan yakıt tüketim veya dolum düzeninden sapma saptandı.',
    }
  );
}

export interface PlainDiagnosticSummary {
  whatHappenedTR: string;
  chartBadgeTR: string;
  whyRiskyPlainTR: string;
  firstActionTR: string;
}

/**
 * Tekil bir anomali kaydını hiç teknik terim kullanmadan herkesin 3 saniyede
 * anlayabileceği (Ne Oldu? / Neden Riskli? / Ne Yapılmalı?) yapısına dönüştürür.
 */
export function buildPlainAnomalyDiagnosticTR(item: AnomalyItem): PlainDiagnosticSummary {
  const rset = new Set(item.triggered_rules);
  const ctx = item.context ?? {};

  if (item.engine_type === 'CNG') {
    const cons =
      typeof ctx['consumption_m3_per_100km'] === 'number'
        ? (ctx['consumption_m3_per_100km'] as number)
        : null;
    const meanVal =
      typeof ctx['baseline_mean'] === 'number'
        ? (ctx['baseline_mean'] as number)
        : typeof ctx['vehicle_mean_m3_per_100km'] === 'number'
          ? (ctx['vehicle_mean_m3_per_100km'] as number)
          : null;
    const vol = typeof ctx['volume_m3'] === 'number' ? (ctx['volume_m3'] as number) : null;
    const dkm = typeof ctx['delta_km'] === 'number' ? (ctx['delta_km'] as number) : null;

    const pctDiff =
      cons !== null && meanVal !== null && meanVal > 0
        ? Math.round(((cons - meanVal) / meanVal) * 100)
        : null;

    let whatHappenedTR = 'Yüksek Yakıt Tüketimi';
    let chartBadgeTR = 'Sınır Aşımı: Fazla Tüketim';
    if (rset.has('CHRONIC_PEER_OUTLIER') && !rset.has('SPC_3SIGMA_BREACH')) {
      whatHappenedTR = 'Aynı Model Emsallerden Sürekli Fazla Tüketim';
      chartBadgeTR = 'Model Üstü Kronik Tüketim';
    } else if (rset.has('SPC_3SIGMA_BREACH') || rset.has('ROBUST_MAD_OUTLIER')) {
      whatHappenedTR = 'Tek Seferde Aşırı Yakıt Tüketimi (Ani Sıçrama)';
      chartBadgeTR =
        pctDiff !== null && pctDiff > 0
          ? `Ani Yüksek Tüketim (+%${pctDiff})`
          : 'Sınır Aşımı: Ani Tüketim';
    } else if (rset.has('CUSUM_PERSISTENT_SHIFT')) {
      whatHappenedTR = 'Uzun Süredir Biriken Fazla Tüketim';
      chartBadgeTR = 'Biriken Fazla Tüketim';
    } else if (rset.has('EWMA_CREEPING_DRIFT')) {
      whatHappenedTR = 'Son Dolumlarda Kademeli Artan Sarfiyat';
      chartBadgeTR = 'Yükselen Tüketim Eğilimi';
    } else if (rset.has('ISOLATION_FOREST_OUTLIER')) {
      whatHappenedTR = 'Gidilen Yol ile Alınan Gaz Uyumsuzluğu';
      chartBadgeTR = 'Yol-Yakıt Uyumsuzluğu';
    }

    const whyParts: string[] = [];
    if (cons !== null && meanVal !== null) {
      whyParts.push(
        `Bu otobüs normalde 100 km'de ortalama ${formatNumberTR(meanVal, 1)} m³ gaz yakarken bu işlemde ${formatNumberTR(cons, 1)} m³ yaktı${pctDiff !== null && pctDiff > 0 ? ` (+%${pctDiff} normalin üzerinde)` : ''}.`
      );
    } else if (vol !== null && dkm !== null) {
      whyParts.push(
        `${formatIntegerTR(dkm)} km yol karşılığında ${formatNumberTR(vol, 1)} m³ gaz alındı.`
      );
    }
    if (item.estimated_excess_fuel > 0) {
      whyParts.push(
        `Yaklaşık +${formatNumberTR(item.estimated_excess_fuel, 1)} m³ fazladan gaz sarfiyatı oluştu.`
      );
    }

    return {
      whatHappenedTR,
      chartBadgeTR,
      whyRiskyPlainTR: whyParts.join(' ') || humanizeInspectionReasonTR(item.explanation_tr),
      firstActionTR:
        'Kilometre sayacını ve son dolum miktarını doğrulayın; sapma sürüyorsa aracı gaz sızdırmazlık ve enjektör/regülatör kontrolüne yönlendirin.',
    };
  }

  const liters = typeof ctx['volume_liters'] === 'number' ? (ctx['volume_liters'] as number) : null;
  const deltaH = typeof ctx['delta_hours'] === 'number' ? (ctx['delta_hours'] as number) : null;
  const stMed =
    typeof ctx['station_median_liters'] === 'number'
      ? (ctx['station_median_liters'] as number)
      : null;

  let whatHappenedTR = 'Olağan Dışı Motorin Dolumu';
  let chartBadgeTR = 'Olağan Dışı Dolum';
  if (rset.has('TANK_CAPACITY_OVERFILL')) {
    whatHappenedTR = 'Aracın Fiziksel Depo Kapasitesi Aşımı';
    chartBadgeTR =
      liters !== null ? `Depo Aşımı (${formatNumberTR(liters, 0)} L)` : 'Depo Kapasitesi Aşımı';
  } else if (rset.has('POISSON_RAPID_REFUEL')) {
    whatHappenedTR = 'Depo Bitmeden Kısa Sürede Tekrar Dolum';
    chartBadgeTR =
      deltaH !== null ? `Kısa Süreli Alım (${formatNumberTR(deltaH, 1)} sa)` : 'Kısa Süreli Alım';
  } else if (rset.has('STATION_EXCESS_VOLUME')) {
    whatHappenedTR = 'Emsal Otobüslerden Çok Daha Fazla Alım';
    chartBadgeTR = liters !== null ? `Fazla Dolum (${formatNumberTR(liters, 0)} L)` : 'Fazla Dolum';
  } else if (rset.has('NIGHT_OUT_OF_HOURS_REFUEL')) {
    whatHappenedTR = 'Gece Sefer Dışı Saatte (00:00–05:00) Dolum';
    chartBadgeTR = 'Gece Alımı (00:00–05:00)';
  } else if (rset.has('EWMA_FREQUENCY_DRIFT')) {
    whatHappenedTR = 'Sıklaşan Dolum Aralığı ve Yüksek Çekiş';
    chartBadgeTR = 'Sıklaşan Dolum';
  }

  const dParts: string[] = [];
  if (rset.has('POISSON_RAPID_REFUEL') && deltaH !== null && liters !== null) {
    dParts.push(
      `Önceki dolumdan yalnızca ${formatNumberTR(deltaH, 1)} saat sonra tekrar ${formatNumberTR(liters, 0)} L motorin alındı (normal seferde bu sürede depo boşalmaz).`
    );
  } else if (liters !== null && stMed !== null && liters > stMed) {
    const pctL = Math.round(((liters - stMed) / Math.max(stMed, 1)) * 100);
    dParts.push(
      `Bu istasyonda emsal otobüsler ortalama ${formatNumberTR(stMed, 0)} L alırken bu işlemde ${formatNumberTR(liters, 0)} L (+%${pctL} fazla) yakıt alındı.`
    );
  } else if (liters !== null) {
    dParts.push(`İşlemde ${formatNumberTR(liters, 1)} L motorin dolumu kaydedildi.`);
  }

  return {
    whatHappenedTR,
    chartBadgeTR,
    whyRiskyPlainTR: dParts.join(' ') || humanizeInspectionReasonTR(item.explanation_tr),
    firstActionTR:
      'Aracın o gün çift vardiya, ek sefer veya sabah erken çıkış görev emri olup olmadığını puantaj cetvelinden doğrulayın.',
  };
}

export interface BusStatusGuideItem {
  status: FleetCommandVehicle['inspection_status'];
  title: string;
  isRisky: boolean;
  summaryTR: string;
  actionHintTR: string;
}

/**
 * Otobüs risk sınıflandırmasının sade ve jargonsuz açıklamaları (_build_vehicle_inspection_verdict ile uyumlu).
 */
export const BUS_STATUS_GUIDE_TR: readonly BusStatusGuideItem[] = [
  {
    status: 'INSPECTION_RECOMMENDED',
    title: 'İnceleme Önerisi',
    isRisky: true,
    summaryTR:
      'Son 14 günde birden fazla kontrolün aynı anda uyardığı veya dönem boyunca tekrarlayan (kronik) fazla yakıt / olağan dışı dolum saptanan otobüsler.',
    actionHintTR: 'Öncelikli olarak saha fişi veya servis kontrolüne alınmalıdır.',
  },
  {
    status: 'WATCHLIST',
    title: 'Önleyici İzleme',
    isRisky: false,
    summaryTR:
      'Tekil veya daha eski tarihli sınırlı bir sapma görülmüş, ancak henüz tekrarlayan ya da acil servis gerektiren düzeye çıkmamış otobüsler.',
    actionHintTR:
      'Acil arıza demek değildir; gelecek dolumlarda kendiliğinden düzelip düzelmediği takip edilir.',
  },
  {
    status: 'NORMAL',
    title: 'Normal Seyir',
    isRisky: false,
    summaryTR:
      'Yakıt tüketimi, dolum sıklığı ve dolum saatleri hem aracın kendi geçmişiyle hem de emsal filoyla uyumlu seyreden otobüsler.',
    actionHintTR: 'Ek kontrol gerekmez.',
  },
];

/**
 * Teknik algoritma kodlarını tekil sırayı koruyarak sade Türkçe neden etiketlerine dönüştürür.
 */
export function getBusPlainTagsTR(distinctAlgorithms: string[], limit = 2): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const code of distinctAlgorithms) {
    const label = ruleHumanBadgeTR(code);
    if (!seen.has(label)) {
      seen.add(label);
      out.push(label);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/**
 * Kart ve liste satırlarında sıradan bir kullanıcının tek bakışta "Neden?" sorusuna cevap alacağı 1 cümle üretir.
 */
export function buildBusPlainReasonLineTR(
  bus: Pick<
    FleetCommandVehicle,
    | 'inspection_status'
    | 'distinct_algorithms'
    | 'anomaly_count'
    | 'tx_count'
    | 'excess_fuel'
    | 'fuel_unit'
    | 'recommended_action_tr'
  >
): string {
  if (bus.inspection_status === 'NORMAL' || bus.anomaly_count === 0) {
    return 'Tüm yakıt ve dolum kontrolleri aracın geçmişi ve filo ile uyumlu.';
  }

  const tags = getBusPlainTagsTR(bus.distinct_algorithms, 2);

  if (bus.inspection_status === 'INSPECTION_RECOMMENDED') {
    if (bus.excess_fuel > 0) {
      if (tags.length > 0) {
        return `${bus.tx_count} dolumun ${bus.anomaly_count} tanesinde sapma (+${formatNumberTR(bus.excess_fuel, 0)} ${bus.fuel_unit} fazla): ${tags.join(' · ')}.`;
      }
      return `${bus.tx_count} dolumun ${bus.anomaly_count} tanesinde olağan dışı yakıt kullanımı (+${formatNumberTR(bus.excess_fuel, 0)} ${bus.fuel_unit} fazla).`;
    }
    if (tags.length > 0) {
      return `${bus.tx_count} dolumun ${bus.anomaly_count} tanesinde olağan dışı kayıt: ${tags.join(' · ')}.`;
    }
    return humanizeInspectionReasonTR(bus.recommended_action_tr);
  }

  if (tags.length > 0) {
    return `Acil değil; ${bus.tx_count} dolumun ${bus.anomaly_count} tanesinde sınırlı/eski sapma görüldü (${tags.join(', ')}).`;
  }
  return 'Acil değil; sınırlı sapma nedeniyle gelecek dolumlar izleniyor.';
}
