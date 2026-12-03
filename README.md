# Belediye Filo Yakıt Analizi ve Karar Destek Sistemi (.exe Masaüstü Sürümü)

Yüksek ölçeklenebilir (20 araçtan 10.000+ araca kadar kasmadan çalışan), modüler ve sıfır-güven (Zero-Trust) yerel masaüstü **(`.exe`)** mimarisiyle çalışan **Filo Yakıt Analizi, Anomali Tespiti ve Açıklanabilir Yapay Zekâ (XAI)** platformu.

## Nasıl Çalıştırılır?
- **Doğrudan Masaüstü Uygulaması (`.exe`):** Ana klasördeki **`Belediye Filo Yakıt Analizi.lnk`** kısayoluna veya `desktop\release\win-unpacked\BelediyeFiloYakitAnalizi.exe` dosyasına çift tıklayın.
  - Siyah konsol (CMD) penceresi veya tarayıcı açmadan doğrudan kendi masaüstü penceresinde başlar.
  - Her açılışta dinamik `127.0.0.1` portu ve 256-bit `X-Desktop-Token` güvenlik anahtarı üretir; dışarıdan erişilemez.
  - Uygulama içindeki **"Test & Tutarlılık Stüdyosu"** butonuna tıkladığınızda (veya `Ctrl+Shift+T`), tüm kategorize testleri ve performans analizlerini çalıştıran **ikinci bağımsız masaüstü penceresi** açılır.

## Mimari Klasörler
- **`desktop/`**: Electron (MIT) masaüstü kabuğu, çift pencere yöneticisi, sıfır-güven alt-süreç (sidecar) kontrolcüsü ve `electron-builder` `.exe` yapılandırması.
- **`backend/`**: Python 3.12, FastAPI, SQLAlchemy 2.0 (SQLite WAL / PostgreSQL `asyncpg`), vektörel ETL ve karantina hattı, ayrıştırılmış Karsan (CNG) ve Mercedes-Benz (Motorin) anomali motorları, Isolation Forest ve Türkçe SHAP XAI.
- **`frontend/`**: React 18, TypeScript (Strict), TailwindCSS, `@tanstack/react-table` + `@tanstack/react-virtual` (binlerce satırda 60 FPS), `@tanstack/react-query` ve Recharts kurumsal yönetim paneli.
- **`test-studio/`**: `matematik`, `veri_kalitesi`, `api_kontrat`, `performans` ve `ui` başlıklarına ayrılmış test ve doğrulama merkezi.
