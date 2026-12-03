import React, { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Columns,
  Eye,
  FileSpreadsheet,
  FolderSync,
  GitMerge,
  Layers,
  Loader2,
  PlusCircle,
  RefreshCw,
  Search,
  SkipForward,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { apiClient } from '../api/client';
import type {
  QuarantineItem,
  ReconciliationItem,
  SmartImportReport,
  SourceFileType,
  VehicleItem,
} from '../api/types';
import { VirtualDataTable } from '../components/VirtualDataTable';
import { formatNumberTR } from '../lib/formatters';

export function DataCenterView(): React.ReactElement {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadType, setUploadType] = useState<SourceFileType>('AUTO_WORKBOOK');
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [previewReport, setPreviewReport] = useState<SmartImportReport | null>(null);
  const [committedReport, setCommittedReport] = useState<SmartImportReport | null>(null);
  const [resetBeforeFolderSync, setResetBeforeFolderSync] = useState<boolean>(false);
  const [search, setSearch] = useState('');
  const [fuelFilter, setFuelFilter] = useState<'ALL' | 'CNG' | 'DIESEL'>('ALL');
  const [showQuarantine, setShowQuarantine] = useState(false);
  const [showReconciliation, setShowReconciliation] = useState(false);

  const workspaceFilesQuery = useQuery({
    queryKey: ['workspace-excel-files'],
    queryFn: apiClient.getWorkspaceFiles,
  });

  const vehiclesQuery = useQuery({
    queryKey: ['vehicles', fuelFilter, search],
    queryFn: () =>
      apiClient.getVehicles({
        fuelType: fuelFilter === 'ALL' ? undefined : fuelFilter,
        search: search || undefined,
        limit: 500,
      }),
  });

  const quarantineQuery = useQuery({
    queryKey: ['quarantine', search],
    queryFn: () => apiClient.getQuarantine({ search: search || undefined, limit: 200 }),
  });

  const reconciliationQuery = useQuery({
    queryKey: ['reconciliation-duplicates'],
    queryFn: () => apiClient.getReconciliation(true),
    enabled: showReconciliation,
  });

  const previewMutation = useMutation({
    mutationFn: ({
      file,
      sourceType,
      sheetName,
    }: {
      file: File;
      sourceType: SourceFileType;
      sheetName?: string;
    }) => apiClient.previewSmartImport(file, sourceType, sheetName || undefined),
    onSuccess: (rep) => {
      setPreviewReport(rep);
      setCommittedReport(null);
    },
  });

  const syncMutation = useMutation({
    mutationFn: ({
      file,
      sourceType,
      sheetName,
    }: {
      file: File;
      sourceType: SourceFileType;
      sheetName?: string;
    }) => apiClient.executeSmartSync(file, sourceType, sheetName || undefined),
    onSuccess: (rep) => {
      setCommittedReport(rep);
      setPreviewReport(null);
      setPendingFile(null);
      setSelectedSheet('');
      void queryClient.invalidateQueries();
    },
  });

  const syncWorkspaceMutation = useMutation({
    mutationFn: ({ fileName, reset }: { fileName: string; reset: boolean }) =>
      apiClient.syncWorkspaceFile(fileName, reset),
    onSuccess: (rep) => {
      setCommittedReport(rep);
      setPreviewReport(null);
      void queryClient.invalidateQueries();
    },
  });

  const seedInitialMutation = useMutation({
    mutationFn: () => apiClient.seedDataset(20),
    onSuccess: () => {
      void queryClient.invalidateQueries();
    },
  });

  const handleFileSelect = (file: File | undefined): void => {
    if (!file) return;
    setPendingFile(file);
    setSelectedSheet('');
    previewMutation.mutate({ file, sourceType: uploadType });
  };

  const vehicleColumns = useMemo<ColumnDef<VehicleItem, unknown>[]>(
    () => [
      {
        accessorKey: 'plate_number',
        header: 'Plaka',
        cell: (info) => (
          <span className="font-mono font-bold text-white">{String(info.getValue())}</span>
        ),
      },
      {
        accessorKey: 'fuel_type',
        header: 'Yakıt Tipi',
        cell: (info) => {
          const val = String(info.getValue());
          return (
            <span
              className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${
                val === 'CNG'
                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
              }`}
            >
              {val === 'CNG' ? 'CNG' : 'Motorin'}
            </span>
          );
        },
      },
      { accessorKey: 'brand', header: 'Marka' },
      { accessorKey: 'model', header: 'Model' },
      { accessorKey: 'manufacture_year', header: 'Model Yılı' },
      { accessorKey: 'current_garage', header: 'Aktif Garaj' },
      {
        accessorKey: 'data_quality_score',
        header: 'Veri Güvenilirliği',
        cell: (info) => {
          const score = Number(info.getValue());
          const color =
            score >= 95 ? 'text-emerald-400' : score >= 80 ? 'text-amber-300' : 'text-rose-400';
          return (
            <span className={`font-mono font-bold ${color}`}>%{formatNumberTR(score, 1)}</span>
          );
        },
      },
    ],
    []
  );

  const quarantineColumns = useMemo<ColumnDef<QuarantineItem, unknown>[]>(
    () => [
      {
        accessorKey: 'plate_hint',
        header: 'Plaka',
        cell: (info) => (
          <span className="font-mono text-slate-200">{String(info.getValue() ?? 'Belirsiz')}</span>
        ),
      },
      {
        accessorKey: 'severity',
        header: 'İşlem',
        cell: (info) => {
          const sev = String(info.getValue());
          return (
            <span
              className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                sev === 'REJECTED'
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
              }`}
            >
              {sev === 'REJECTED' ? 'Reddedildi' : 'Sayaç İzole Edildi'}
            </span>
          );
        },
      },
      {
        accessorKey: 'error_code',
        header: 'Kural Kodu',
        cell: (info) => (
          <span className="font-mono text-[11px] text-indigo-300">{String(info.getValue())}</span>
        ),
      },
      {
        accessorKey: 'error_message_tr',
        header: 'Ayıklanma Gerekçesi',
        cell: (info) => <span className="text-xs text-slate-300">{String(info.getValue())}</span>,
      },
    ],
    []
  );

  const reconciliationColumns = useMemo<ColumnDef<ReconciliationItem, unknown>[]>(
    () => [
      {
        accessorKey: 'plate_number',
        header: 'Plaka',
        cell: (info) => (
          <span className="font-mono font-bold text-white">{String(info.getValue())}</span>
        ),
      },
      { accessorKey: 'garage_name', header: 'Garaj' },
      { accessorKey: 'period_label', header: 'Dönem' },
      {
        accessorKey: 'resolution_action',
        header: 'Çözüm Kuralı',
        cell: (info) => (
          <span className="font-mono text-xs text-indigo-300">{String(info.getValue())}</span>
        ),
      },
      {
        accessorKey: 'resolution_note_tr',
        header: 'Mutabakat Notu',
        cell: (info) => <span className="text-xs text-slate-300">{String(info.getValue())}</span>,
      },
    ],
    []
  );

  const totalVehicles = vehiclesQuery.data?.total ?? 0;
  const totalQuarantine = quarantineQuery.data?.total ?? 0;
  const workspaceFiles = workspaceFilesQuery.data ?? [];

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            Akıllı Çok-Sayfalı Veri Aktarımı & Başlık Eşleştirme
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Farklı adlandırılmış eş anlamlı kolonları otomatik tanıyan, yeni başlıkları kayıpsız
            koruyan ve çok sayfalı Excel çalışma kitaplarını birleştiren motor
          </p>
        </div>

        <button
          type="button"
          data-testid="reconciliation-detail-inspect-btn"
          onClick={() => setShowReconciliation((prev) => !prev)}
          className="btn-glass-inspect"
        >
          <GitMerge className="w-3.5 h-3.5 text-indigo-400" />
          <span>
            {showReconciliation
              ? 'Plaka Mutabakat Günlüğünü Gizle'
              : 'Plaka Mutabakatlarını Detaylı İncele'}
          </span>
        </button>
      </div>

      {/* Çalışma Klasöründeki Hazır Excel Dosyaları Hızlı Senkronizasyon Kartı */}
      {workspaceFiles.length > 0 && (
        <div className="card-interactive rounded-[22px] border border-emerald-500/30 bg-slate-900/85 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center">
                <FolderSync className="w-5 h-5 text-emerald-400" />
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                  Çalışma Alanında Yüklenen Dosyalar Algılandı
                </span>
                <h3 className="text-sm font-bold text-white">
                  {workspaceFiles.length} Adet Çok-Sayfalı Excel Çalışma Kitabı Hazır
                </h3>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={resetBeforeFolderSync}
                  onChange={(e) => setResetBeforeFolderSync(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-950 text-emerald-500 focus:ring-0"
                />
                Önceki kayıtları temizle
              </label>

              <button
                type="button"
                disabled={syncWorkspaceMutation.isPending}
                onClick={() =>
                  syncWorkspaceMutation.mutate({
                    fileName: 'ALL',
                    reset: resetBeforeFolderSync,
                  })
                }
                className="px-4 py-2 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs inline-flex items-center gap-2 transition disabled:opacity-50"
              >
                {syncWorkspaceMutation.isPending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
                Tüm Klasörü Tek Tıkla Birleştir & Analiz Et
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {workspaceFiles.map((wf) => (
              <div
                key={wf.file_name}
                className="rounded-[14px] border border-slate-800 bg-slate-950/75 p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-xs font-bold text-white truncate">{wf.file_name}</div>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] font-mono text-slate-400 mr-1">
                      {wf.size_kb} KB · {wf.sheet_names.length} sayfa:
                    </span>
                    {wf.sheet_names.slice(0, 4).map((sh) => (
                      <span
                        key={sh}
                        className="text-[10px] px-2 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-800"
                      >
                        {sh}
                      </span>
                    ))}
                    {wf.sheet_names.length > 4 && (
                      <span className="text-[10px] text-slate-400">
                        +{wf.sheet_names.length - 4} sayfa
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={syncWorkspaceMutation.isPending}
                  onClick={() =>
                    syncWorkspaceMutation.mutate({ fileName: wf.file_name, reset: false })
                  }
                  className="btn-glass-inspect shrink-0"
                >
                  <span>Aktar</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Manuel Dosya Seçimi ve Akıllı Başlık / Sayfa Önizleme Sihirbazı */}
      <div className="card-interactive rounded-[22px] border border-slate-800 bg-slate-900/80 p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-500/15 border border-indigo-500/35 flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5 text-indigo-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">
                Bilgisayardan Excel / CSV Yükle & Başlıkları Detaylı Önizle
              </h3>
              <p className="text-xs text-slate-400">
                Çok sayfalı Excel dosyalarındaki sayfaları, eş anlamlı kolonları ve güven skorlarını
                veritabanına yazmadan önce kontrol eder.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Aktarılacak Veri Tipi"
              value={uploadType}
              onChange={(e) => {
                const next = e.target.value as SourceFileType;
                setUploadType(next);
                if (pendingFile) {
                  previewMutation.mutate({ file: pendingFile, sourceType: next });
                }
              }}
              className="bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-200 focus:outline-none focus:border-indigo-400"
            >
              <option value="AUTO_WORKBOOK">
                Akıllı Çalışma Kitabı (Tüm Sayfaları Otomatik Tanı)
              </option>
              <option value="CNG_TRANSACTIONS">CNG İkmal Kayıtları</option>
              <option value="DIESEL_TRANSACTIONS">Motorin İkmal Kayıtları</option>
              <option value="FLEET_SUMMARY">Filo Araç / Karne Özeti</option>
              <option value="OPERATIONS_TELEMETRY">Sefer, Hat, Şoför & Aylık Özet</option>
            </select>

            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                handleFileSelect(e.target.files?.[0]);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              disabled={previewMutation.isPending || syncMutation.isPending}
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 rounded-full bg-indigo-500 hover:bg-indigo-400 text-white font-semibold text-xs inline-flex items-center gap-2 transition disabled:opacity-50"
            >
              {previewMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <UploadCloud className="w-4 h-4" />
              )}
              Excel / CSV Seç ve Analiz Et
            </button>
          </div>
        </div>

        {previewReport && pendingFile && (
          <div className="rounded-[16px] border border-indigo-500/40 bg-slate-950/90 p-5 space-y-5 animate-scene-in">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <span className="text-xs font-bold text-indigo-300 uppercase tracking-wider">
                  Aktarım Öncesi Akıllı Şema & Fark Önizlemesi
                </span>
                <h4 className="text-sm font-semibold text-white mt-0.5">
                  {previewReport.file_name} (
                  {previewReport.total_rows_in_file.toLocaleString('tr-TR')} satır ·{' '}
                  {previewReport.duration_ms} ms)
                </h4>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPreviewReport(null);
                    setPendingFile(null);
                    setSelectedSheet('');
                  }}
                  className="px-3 py-1.5 rounded-full bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
                >
                  İptal
                </button>
                <button
                  type="button"
                  disabled={syncMutation.isPending}
                  onClick={() =>
                    syncMutation.mutate({
                      file: pendingFile,
                      sourceType: uploadType,
                      sheetName: selectedSheet || undefined,
                    })
                  }
                  className="px-4 py-1.5 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5"
                >
                  {syncMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Değişiklikleri Onayla ve Analizi Güncelle
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-[14px] bg-emerald-500/10 border border-emerald-500/30 p-3.5">
                <div className="flex items-center gap-1.5 text-xs text-emerald-300 font-semibold">
                  <PlusCircle className="w-4 h-4" /> Yeni Eklenecek
                </div>
                <div className="text-2xl font-bold text-white mt-1 tabular-nums">
                  +{previewReport.inserted_count.toLocaleString('tr-TR')}
                </div>
              </div>

              <div className="rounded-[14px] bg-sky-500/10 border border-sky-500/30 p-3.5">
                <div className="flex items-center gap-1.5 text-xs text-sky-300 font-semibold">
                  <RefreshCw className="w-4 h-4" /> Mevcut Kaydı Güncelleyecek
                </div>
                <div className="text-2xl font-bold text-white mt-1 tabular-nums">
                  ~{previewReport.updated_count.toLocaleString('tr-TR')}
                </div>
              </div>

              <div className="rounded-[14px] bg-slate-800/60 border border-slate-700 p-3.5">
                <div className="flex items-center gap-1.5 text-xs text-slate-300 font-semibold">
                  <SkipForward className="w-4 h-4" /> Mükerrer Önlenen
                </div>
                <div className="text-2xl font-bold text-slate-200 mt-1 tabular-nums">
                  {(
                    previewReport.unchanged_skipped_count +
                    previewReport.in_file_duplicates_collapsed
                  ).toLocaleString('tr-TR')}
                </div>
              </div>

              <div className="rounded-[14px] bg-amber-500/10 border border-amber-500/30 p-3.5">
                <div className="flex items-center gap-1.5 text-xs text-amber-300 font-semibold">
                  <AlertTriangle className="w-4 h-4" /> Hatalı / Karantina
                </div>
                <div className="text-2xl font-bold text-white mt-1 tabular-nums">
                  {previewReport.quarantined_count.toLocaleString('tr-TR')}
                </div>
              </div>
            </div>

            {previewReport.sheets_detected.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300 inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-indigo-400" />
                    Algılanan Excel Sayfaları ({previewReport.sheets_detected.length} Sekme)
                  </span>
                  {selectedSheet && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSheet('');
                        previewMutation.mutate({ file: pendingFile, sourceType: uploadType });
                      }}
                      className="text-[11px] text-indigo-300 hover:text-white"
                    >
                      Tüm Uygun Sayfaları Seç
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                  {previewReport.sheets_detected.map((sh) => (
                    <button
                      key={sh.sheet_name}
                      type="button"
                      onClick={() => {
                        setSelectedSheet(sh.sheet_name);
                        previewMutation.mutate({
                          file: pendingFile,
                          sourceType: uploadType,
                          sheetName: sh.sheet_name,
                        });
                      }}
                      className={`text-left px-3 py-2.5 rounded-xl border text-xs transition ${
                        sh.processed
                          ? 'bg-indigo-500/15 border-indigo-500/40 text-white'
                          : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold truncate">{sh.sheet_name}</span>
                        <span className="font-mono text-[10px] text-slate-400 shrink-0">
                          {sh.row_count} satır
                        </span>
                      </div>
                      <div className="text-[11px] text-indigo-300 mt-0.5 truncate">
                        → {sh.detected_label_tr}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {previewReport.column_mappings.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-300 inline-flex items-center gap-1.5">
                  <Columns className="w-3.5 h-3.5 text-emerald-400" />
                  Algılanan Başlıklar & Güven Skorları ({previewReport.column_mappings.length})
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                  {previewReport.column_mappings.map((cm) => {
                    const isExact = cm.match_type === 'EXACT';
                    const isSyn = cm.match_type === 'SYNONYM' || cm.match_type === 'FUZZY';
                    return (
                      <div
                        key={cm.raw_header}
                        className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 flex flex-col gap-1 text-xs"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-mono font-semibold text-white truncate">
                            {cm.raw_header}
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-semibold shrink-0 ${
                              isExact
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : isSyn
                                  ? 'bg-cyan-500/15 text-cyan-300'
                                  : 'bg-purple-500/15 text-purple-300'
                            }`}
                          >
                            %{Math.round(cm.confidence * 100)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 inline-flex items-center gap-1 truncate">
                          <ArrowRight className="w-3 h-3 text-slate-500 shrink-0" />
                          <span className="truncate">{cm.canonical_label_tr}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {committedReport && (
          <div className="rounded-[16px] border border-emerald-500/40 bg-emerald-500/10 px-4 py-3.5 text-xs text-emerald-100 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  <strong>{committedReport.file_name}</strong> başarıyla senkronize edildi:{' '}
                  <strong>
                    +{committedReport.inserted_count.toLocaleString('tr-TR')} yeni kayıt
                  </strong>
                  ,{' '}
                  <strong>
                    {committedReport.updated_count.toLocaleString('tr-TR')} güncellenen profil/kayıt
                  </strong>
                  .
                </span>
              </div>
              <button
                type="button"
                onClick={() => setCommittedReport(null)}
                className="text-emerald-300 hover:text-white font-semibold"
              >
                Tamam
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Plaka Mutabakat Günlüğü (Detaylı İncele Açıldığında) */}
      {showReconciliation && (
        <div
          data-testid="datacenter-reconciliation-panel"
          className="card-interactive rounded-[22px] border border-indigo-500/35 bg-slate-900/80 p-5 space-y-3 animate-scene-in"
        >
          <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-2">
            <GitMerge className="w-4 h-4" /> Mükerrer Plaka & Garaj Mutabakat Günlüğü (
            {reconciliationQuery.data?.total ?? 0})
          </h4>
          {(reconciliationQuery.data?.items.length ?? 0) === 0 ? (
            <p className="text-xs text-slate-400">
              Aktif veri setinde çakışan plaka veya garaj mutabakat kaydı bulunmuyor.
            </p>
          ) : (
            <VirtualDataTable
              data={reconciliationQuery.data?.items ?? []}
              columns={reconciliationColumns}
              heightPx={220}
              exportFileName="plaka_mutabakat_gunlugu.csv"
            />
          )}
        </div>
      )}

      {/* Filo Envanteri Arama ve Liste */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            Kayıtlı Filo Envanteri ({totalVehicles.toLocaleString('tr-TR')} Otobüs)
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Plaka veya garaj ara..."
                className="w-full bg-slate-900 border border-slate-800 rounded-full pl-8 pr-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            {(['ALL', 'CNG', 'DIESEL'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFuelFilter(f)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition ${
                  fuelFilter === f
                    ? 'bg-emerald-500 text-slate-950 border-emerald-500 font-bold'
                    : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                {f === 'ALL' ? 'Tümü' : f === 'CNG' ? 'CNG' : 'Motorin'}
              </button>
            ))}
          </div>
        </div>

        {totalVehicles === 0 && !vehiclesQuery.isLoading ? (
          <div className="rounded-[22px] border border-slate-800 bg-slate-900/60 p-10 text-center space-y-3">
            <p className="text-sm text-slate-300">
              Henüz sisteme araç veya ikmal verisi yüklenmedi.
            </p>
            <button
              type="button"
              onClick={() => seedInitialMutation.mutate()}
              className="btn-glass-inspect"
            >
              <span>Örnek Referans Filoyu Yükle (20 Otobüs)</span>
            </button>
          </div>
        ) : (
          <VirtualDataTable
            data={vehiclesQuery.data?.items ?? []}
            columns={vehicleColumns}
            heightPx={360}
            exportFileName="kayitli_filo_envanteri.csv"
          />
        )}
      </div>

      {/* Karantina Satırları — Detaylı İncele */}
      {totalQuarantine > 0 && (
        <div className="card-interactive rounded-[22px] border border-amber-500/25 bg-slate-900/75 overflow-hidden">
          <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs font-semibold text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Veri Aktarımında Otomatik Ayıklanan / Sayaç Korumasına Alınan Satırlar (
                {totalQuarantine.toLocaleString('tr-TR')})
              </span>
            </div>
            <button
              type="button"
              data-testid="quarantine-detail-inspect-btn"
              onClick={() => setShowQuarantine((s) => !s)}
              className="btn-glass-inspect"
            >
              <Eye className="w-3.5 h-3.5 text-amber-400" />
              <span>{showQuarantine ? 'Karantinayı Gizle' : 'Detaylı İncele'}</span>
              {showQuarantine ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
          {showQuarantine && (
            <div className="p-4 pt-0 animate-scene-in">
              <VirtualDataTable
                data={quarantineQuery.data?.items ?? []}
                columns={quarantineColumns}
                heightPx={240}
                exportFileName="karantina_satirlari.csv"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
