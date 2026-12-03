from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from fuel_analytics.db.models import CngTransaction, DieselTransaction
from fuel_analytics.db.session import build_async_engine, init_db
from fuel_analytics.domain.enums import SourceFileType
from fuel_analytics.ingestion.smart_sync import SmartExcelSyncService


@pytest.fixture
async def smart_session(tmp_path: Path) -> AsyncSession:
    db_file = (tmp_path / "smart_excel.db").as_posix()
    engine = build_async_engine(f"sqlite+aiosqlite:///{db_file}")
    await init_db(engine)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    async with factory() as session:
        yield session
    await engine.dispose()


@pytest.mark.veri_kalitesi
async def test_akilli_excel_ust_uste_binme_engeli_ve_degisen_satir_guncelleme(
    smart_session: AsyncSession,
) -> None:
    """
    İkinci kez yüklenen Excel/CSV verisinde:
      1. Birebir aynı satırların üst üste binmeyip ATLANDIĞINI (unchanged_skipped_count)
      2. Aynı gün/plaka için düzeltilmiş miktar/sayaç varsa ÜZERİNE GÜNCELLENDİĞİNİ (updated_count)
      3. Yalnızca yeni tarihli satırların EKLENDİĞİNİ (inserted_count)
      4. Güncelleme sonrası ardışık m³/100km hesabının otomatik yeniden zincirlendiğini
    doğrular.
    """
    svc = SmartExcelSyncService(smart_session)

    ilk_excel = [
        {"Plaka": "16 BL 101", "Alım Günü": "2026-09-01", "Garaj": "Merkez", "m³": 100.0, "Son Km": 50000.0},
        {"Plaka": "16 BL 101", "Alım Günü": "2026-09-02", "Garaj": "Merkez", "m³": 120.0, "Son Km": 50300.0},
    ]
    r1 = await svc.process_records("eylul_v1.xlsx", ilk_excel, SourceFileType.CNG_TRANSACTIONS)
    assert r1.inserted_count == 2
    assert r1.updated_count == 0
    assert r1.unchanged_skipped_count == 0

    # İkinci yükleme:
    # - 2026-09-01 birebir aynı (ATLANMALI)
    # - 2026-09-02 m³ 120 -> 150 olarak düzeltilmiş (GÜNCELLENMELİ, çift kayıt OLMAMALI!)
    # - 2026-09-03 yeni eklendi (EKLENMELİ)
    # - Ayrıca dosya içinde 2026-09-03 iki kez yanlışlıkla kopyalanmış (DOSYA İÇİ TEKİLLEŞTİRİLMELİ)
    ikinci_excel = [
        {"Plaka": "16 BL 101", "Alım Günü": "2026-09-01", "Garaj": "Merkez", "m³": 100.0, "Son Km": 50000.0},
        {"Plaka": "16 BL 101", "Alım Günü": "2026-09-02", "Garaj": "Merkez", "m³": 150.0, "Son Km": 50300.0},
        {"Plaka": "16 BL 101", "Alım Günü": "2026-09-03", "Garaj": "Merkez", "m³": 114.0, "Son Km": 50600.0},
        {"Plaka": "16 BL 101", "Alım Günü": "2026-09-03", "Garaj": "Merkez", "m³": 114.0, "Son Km": 50600.0},
    ]

    # Önce Dry-Run (Önizleme) kontrolü: Veritabanına hiç dokunmadan farkları raporlamalı!
    preview = await svc.process_records(
        "eylul_v2.xlsx", ikinci_excel, SourceFileType.CNG_TRANSACTIONS, dry_run=True
    )
    assert preview.dry_run is True
    assert preview.in_file_duplicates_collapsed == 1
    assert preview.unchanged_skipped_count == 1
    assert preview.updated_count == 1
    assert preview.inserted_count == 1

    # Henüz veritabanında hala 2 kayıt olmalı
    cnt_before = (await smart_session.execute(select(func.count(CngTransaction.id)))).scalar_one()
    assert cnt_before == 2

    # Şimdi Onaylı Aktarım (Commit)
    r2 = await svc.process_records(
        "eylul_v2.xlsx", ikinci_excel, SourceFileType.CNG_TRANSACTIONS, dry_run=False
    )
    assert r2.inserted_count == 1
    assert r2.updated_count == 1
    assert r2.unchanged_skipped_count == 1

    # Veritabanında üst üste binme olmadan TAM 3 kayıt olmalı ve 2. kaydın tüketimi 50.0 m³/100km güncellenmeli!
    txs = list(
        (await smart_session.execute(select(CngTransaction).order_by(CngTransaction.refuel_date)))
        .scalars()
        .all()
    )
    assert len(txs) == 3
    assert txs[1].volume_m3 == 150.0
    assert txs[1].consumption_m3_per_100km == 50.0
    assert txs[2].consumption_m3_per_100km == 38.0


@pytest.mark.veri_kalitesi
async def test_motorin_akilli_aktarim_guncelleme_ve_sure_zinciri(
    smart_session: AsyncSession,
) -> None:
    """Motorin dosyasında güncellenen işlemin çiftlenmediğini ve süre zincirini koruduğunu doğrular."""
    svc = SmartExcelSyncService(smart_session)
    v1 = [
        {"Plaka": "34 MB 201", "Tarih-Saat": "2026-09-10 08:00:00", "İstasyon": "Merkez", "Litre": 180.0},
        {"Plaka": "34 MB 201", "Tarih-Saat": "2026-09-11 08:00:00", "İstasyon": "Merkez", "Litre": 190.0},
    ]
    await svc.process_records("dizel_v1.csv", v1, SourceFileType.DIESEL_TRANSACTIONS)

    v2 = [
        {"Plaka": "34 MB 201", "Tarih-Saat": "2026-09-10 08:00:00", "İstasyon": "Merkez", "Litre": 180.0},
        {"Plaka": "34 MB 201", "Tarih-Saat": "2026-09-11 08:00:00", "İstasyon": "Doğu", "Litre": 215.0},
    ]
    rep = await svc.process_records("dizel_v2.csv", v2, SourceFileType.DIESEL_TRANSACTIONS)
    assert rep.inserted_count == 0
    assert rep.updated_count == 1
    assert rep.unchanged_skipped_count == 1

    total = (await smart_session.execute(select(func.count(DieselTransaction.id)))).scalar_one()
    assert total == 2
