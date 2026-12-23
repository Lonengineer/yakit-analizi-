import React, { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Columns,
  Database,
  Eye,
  FileSpreadsheet,
  FolderSync,
  GitMerge,
  Layers,
  Loader2,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldCheck,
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

function RowAccountingPanel({ report }: { report: SmartImportReport }): React.ReactElement {
  const inactiveEmpty = report.inactive_empty_count ?? 0;
  const missingOdo = report.missing_odometer_preserved_count ?? 0;
  const isolatedWarn = report.isolated_warning_count ?? 0;
  const rejectedQuar = report.rejected_quarantine_count ?? report.quarantined_count;
  const duplicates = report.unchanged_skipped_count + report.in_file_duplicates_collapsed;
  const balanced = report.row_accounting_balanced ?? true;
  const breakdownEntries = Object.entries(report.quarantine_breakdown ?? {});

  return (
    <div
      data-testid="row-accounting-panel"
      className="surface-card p-4 space-y-3 border border-[var(--border-default)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
          <ShieldCheck className="w-4 h-4 text-[var(--accent-ink)] shrink-0" />
          <span>%100 Satır Muhasebesi (Kayıp Satır Kontrolü)</span>
        </div>
        <span
          className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
            balanced ? 'badge-normal' : 'badge-warning'
          }`}
        >
          {balanced
            ? `${report.total_rows_in_file.toLocaleString('tr-TR')} / ${report.total_rows_in_file.toLocaleString('tr-TR')} Satır Dengede`
            : 'Satır Kontrolü Uyarısı'}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
        <div className="surface-subtle p-2.5">
          <div className="text-[10px] text-[var(--text-muted)]">Dosya Toplamı</div>
          <div className="font-mono font-bold text-[var(--text-primary)] mt-0.5">
            {report.total_rows_in_file.toLocaleString('tr-TR')}
          </div>
        </div>
        <div className="surface-subtle p-2.5">
          <div className="text-[10px] text-[var(--text-muted)]">Aktarılan (+Yeni/Güncel)</div>
          <div className="font-mono font-bold text-[var(--status-normal-fg)] mt-0.5">
            +{(report.inserted_count + report.updated_count).toLocaleString('tr-TR')}
          </div>
        </div>
        <div className="surface-subtle p-2.5">
          <div className="text-[10px] text-[var(--text-muted)]">Mükerrer / Değişmeyen</div>
          <div className="font-mono font-bold text-[var(--text-secondary)] mt-0.5">
            {duplicates.toLocaleString('tr-TR')}
          </div>
        </div>
        <div className="surface-subtle p-2.5">
          <div className="text-[10px] text-[var(--text-muted)]">Yakıtsız / Pasif Gün</div>
          <div className="font-mono font-bold text-[var(--text-secondary)] mt-0.5">
            {inactiveEmpty.toLocaleString('tr-TR')}
          </div>
        </div>
        <div className="surface-subtle p-2.5">
          <div className="text-[10px] text-[var(--text-muted)]">Eksik KM Korunan</div>
          <div className="font-mono font-bold text-[var(--series-cng)] mt-0.5">
            {missingOdo.toLocaleString('tr-TR')}
          </div>
        </div>
        <div className="surface-subtle p-2.5">
          <div className="text-[10px] text-[var(--text-muted)]">Sayaç İzole / Karantina</div>
          <div className="font-mono font-bold text-[var(--status-warning-fg)] mt-0.5">
            {isolatedWarn.toLocaleString('tr-TR')} / {rejectedQuar.toLocaleString('tr-TR')}
          </div>
        </div>
      </div>

      {breakdownEntries.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)] text-[11px]">
          <span className="text-[var(--text-muted)] mr-1">Ayıklama / Koruma Kırılımı:</span>
          {breakdownEntries.map(([code, cnt]) => (
            <span
              key={code}
              className="px-2 py-0.5 rounded surface-subtle font-mono text-[var(--text-secondary)]"
            >
              {code}: {cnt}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function DataCenterView(): React.ReactElement {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadType, setUploadType] = useState<SourceFileType>('AUTO_WORKBOOK');
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [previewReport, setPreviewReport] = useState<SmartImportReport | null>(null);
  const [committedReport, setCommittedReport] = useState<SmartImportReport | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [search, setSearch] = useState('');
  const [fuelFilter, setFuelFilter] = useState<'ALL' | 'CNG' | 'DIESEL'>('ALL');
  const [showQuarantine, setShowQuarantine] = useState(false);
  const [showReconciliation, setShowReconciliation] = useState(false);

  const storageInfoQuery = useQuery({
    queryKey: ['system-storage-info'],
    queryFn: apiClient.getStorageInfo,
  });

  const batchesQuery = useQuery({
    queryKey: ['ingestion-batches'],
    queryFn: () => apiClient.getIngestionBatches(15),
  });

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
          <span className="font-mono font-bold text-[var(--text-primary)]">
            {String(info.getValue())}
          </span>
        ),
      },
      {
        accessorKey: 'fuel_type',
        header: 'Yakıt Tipi',
        cell: (info) => {
          const val = String(info.getValue());
          return (
            <span
              className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                val === 'CNG' ? 'badge-cng' : 'badge-diesel'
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
            score >= 95
              ? 'text-[var(--status-normal-fg)]'
              : score >= 80
                ? 'text-[var(--status-warning-fg)]'
                : 'text-[var(--status-critical-fg)]';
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
          <span className="font-mono text-[var(--text-primary)] font-semibold">
            {String(info.getValue() ?? 'Belirsiz')}
          </span>
        ),
      },
      {
        accessorKey: 'severity',
        header: 'İşlem',
        cell: (info) => {
          const sev = String(info.getValue());
          return (
            <span
              className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                sev === 'REJECTED' ? 'badge-critical' : 'badge-warning'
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
          <span className="font-mono text-[11px] text-[var(--accent-ink)]">
            {String(info.getValue())}
          </span>
        ),
      },
      {
        accessorKey: 'error_message_tr',
        header: 'Ayıklanma / İzolasyon Gerekçesi',
        cell: (info) => (
          <span className="text-xs text-[var(--text-secondary)]">{String(info.getValue())}</span>
        ),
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
          <span className="font-mono font-bold text-[var(--text-primary)]">
            {String(info.getValue())}
          </span>
        ),
      },
      { accessorKey: 'garage_name', header: 'Garaj' },
      { accessorKey: 'period_label', header: 'Dönem' },
      {
        accessorKey: 'resolution_action',
        header: 'Çözüm Kuralı',
        cell: (info) => (
          <span className="font-mono text-xs text-[var(--accent-ink)]">
            {String(info.getValue())}
          </span>
        ),
      },
      {
        accessorKey: 'resolution_note_tr',
        header: 'Mutabakat Notu',
        cell: (info) => (
          <span className="text-xs text-[var(--text-secondary)]">{String(info.getValue())}</span>
        ),
      },
    ],
    []
  );

  const totalVehicles = vehiclesQuery.data?.total ?? 0;
  const totalQuarantine = quarantineQuery.data?.total ?? 0;
  const workspaceFiles = workspaceFilesQuery.data ?? [];
  const storageInfo = storageInfoQuery.data;
  const batches = batchesQuery.data ?? [];
  const activeError =
    previewMutation.error ?? syncMutation.error ?? syncWorkspaceMutation.error ?? null;

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped && /\.(xlsx|xls|csv)$/i.test(dropped.name)) {
      handleFileSelect(dropped);
    }
  };

  return (
    <div className="space-y-6">
      {/* Üst Başlık */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
            Veri Merkezi ve Denetim
          </h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Farklı formatlı Excel/CSV dosyalarını otomatik kolon eşleştirmesi ile içeri aktarın ve
            her satırın muhasebe denetimini görün.
          </p>
        </div>

        <button
          type="button"
          data-testid="reconciliation-detail-inspect-btn"
          onClick={() => setShowReconciliation((prev) => !prev)}
          className="btn-secondary"
        >
          <GitMerge className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
          <span>{showReconciliation ? 'Plaka Mutabakatını Gizle' : 'Plaka Mutabakat Günlüğü'}</span>
        </button>
      </div>

      {activeError && (
        <div
          role="alert"
          className="badge-critical p-3.5 rounded-lg text-xs flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Veri aktarımı sırasında hata oluştu: {String(activeError)}</span>
        </div>
      )}

      {/* Yerel Veri Kalıcılığı ve Depolama Güvencesi */}
      <div
        data-testid="local-storage-banner"
        className="surface-card px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
      >
        <div className="flex items-center gap-2.5 text-[var(--text-secondary)]">
          <Database className="w-4 h-4 text-[var(--accent-ink)] shrink-0" />
          <span>
            <strong className="text-[var(--text-primary)]">Yerel Veri Güvencesi:</strong> Yüklenen
            tüm veriler cihazınızda korunur; uygulamayı kapattığınızda sıfırlanmaz.
          </span>
        </div>
        {storageInfo && (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[var(--text-muted)]">
            <span className="badge-normal px-2 py-0.5 rounded font-sans font-semibold">
              {storageInfo.storage_mode}
            </span>
            <span>{formatNumberTR(storageInfo.db_size_kb, 1)} KB</span>
            <span>·</span>
            <span>{storageInfo.total_batches} aktarım</span>
          </div>
        )}
      </div>

      {/* Çalışma Klasöründeki Hazır Excel Dosyaları Hızlı Senkronizasyon Kartı */}
      {workspaceFiles.length > 0 && (
        <div className="surface-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg surface-subtle flex items-center justify-center">
                <FolderSync className="w-5 h-5 text-[var(--accent-ink)]" />
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-ink)]">
                  Çalışma Klasöründeki Dosyalar
                </span>
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  {workspaceFiles.length} Adet Excel Çalışma Kitabı Hazır
                </h3>
              </div>
            </div>

            <button
              type="button"
              disabled={syncWorkspaceMutation.isPending}
              onClick={() =>
                syncWorkspaceMutation.mutate({
                  fileName: 'ALL',
                  reset: false,
                })
              }
              className="btn-primary"
            >
              {syncWorkspaceMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              Yeni Dosyaları Eşitle ve Analiz Et
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {workspaceFiles.map((wf) => (
              <div
                key={wf.file_name}
                className="surface-subtle p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                    {wf.file_name}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] font-mono text-[var(--text-muted)] mr-1">
                      {wf.size_kb} KB · {wf.sheet_names.length} sayfa:
                    </span>
                    {wf.sheet_names.slice(0, 4).map((sh) => (
                      <span
                        key={sh}
                        className="text-[10px] px-2 py-0.5 rounded bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-default)]"
                      >
                        {sh}
                      </span>
                    ))}
                    {wf.sheet_names.length > 4 && (
                      <span className="text-[10px] text-[var(--text-muted)]">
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
                  className="btn-secondary shrink-0"
                >
                  <span>Aktar</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Manuel Dosya Seçimi / Sürükle-Bırak ve Akıllı Önizleme Sihirbazı */}
      <div
        data-testid="datacenter-dropzone"
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDropFile}
        className={`surface-card p-5 space-y-5 transition ${
          isDragging ? 'border-[var(--accent-primary)] bg-[var(--accent-subtle)]' : ''
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg surface-subtle flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5 text-[var(--accent-ink)]" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                Excel / CSV Yükle veya Sürükle-Bırak
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Dosyayı bu alana sürükleyebilir veya seçebilirsiniz; tüm kolonlar ve sayfalar
                veritabanına yazılmadan önce denetlenir.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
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
              className="control-input px-3 py-2 text-xs font-semibold focus:outline-none"
            >
              <option value="AUTO_WORKBOOK">Akıllı Çalışma Kitabı (Tüm Sayfaları Tanı)</option>
              <option value="CNG_TRANSACTIONS">CNG İkmal Kayıtları</option>
              <option value="DIESEL_TRANSACTIONS">Motorin İkmal Kayıtları</option>
              <option value="FLEET_SUMMARY">Filo Araç Listesi</option>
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
              className="btn-primary"
            >
              {previewMutation.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <UploadCloud className="w-4 h-4" />
              )}
              Excel / CSV Seç ve Önizle
            </button>
          </div>
        </div>

        {previewReport && pendingFile && (
          <div className="surface-subtle p-5 space-y-4 border border-[var(--accent-border)] animate-scene-in">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-default)] pb-3">
              <div>
                <span className="text-[11px] font-bold text-[var(--accent-ink)] uppercase tracking-wider">
                  Aktarım Öncesi Şema ve Fark Önizlemesi
                </span>
                <h4 className="text-sm font-semibold text-[var(--text-primary)] mt-0.5">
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
                  className="btn-secondary"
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
                  className="btn-primary"
                >
                  {syncMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Onayla ve Analizi Güncelle
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="surface-card p-3.5">
                <div className="flex items-center gap-1.5 text-xs text-[var(--status-normal-fg)] font-semibold">
                  <PlusCircle className="w-4 h-4" /> Yeni Eklenecek
                </div>
                <div className="text-2xl font-bold text-[var(--text-primary)] mt-1 tabular-nums">
                  +{previewReport.inserted_count.toLocaleString('tr-TR')}
                </div>
              </div>

              <div className="surface-card p-3.5">
                <div className="flex items-center gap-1.5 text-xs text-[var(--series-cng)] font-semibold">
                  <RefreshCw className="w-4 h-4" /> Güncellenecek
                </div>
                <div className="text-2xl font-bold text-[var(--text-primary)] mt-1 tabular-nums">
                  ~{previewReport.updated_count.toLocaleString('tr-TR')}
                </div>
              </div>

              <div className="surface-card p-3.5">
                <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] font-semibold">
                  <SkipForward className="w-4 h-4" /> Mükerrer Önlenen
                </div>
                <div className="text-2xl font-bold text-[var(--text-primary)] mt-1 tabular-nums">
                  {(
                    previewReport.unchanged_skipped_count +
                    previewReport.in_file_duplicates_collapsed
                  ).toLocaleString('tr-TR')}
                </div>
              </div>

              <div className="surface-card p-3.5">
                <div className="flex items-center gap-1.5 text-xs text-[var(--status-warning-fg)] font-semibold">
                  <AlertTriangle className="w-4 h-4" /> Ayıklanan / Karantina
                </div>
                <div className="text-2xl font-bold text-[var(--text-primary)] mt-1 tabular-nums">
                  {previewReport.quarantined_count.toLocaleString('tr-TR')}
                </div>
              </div>
            </div>

            <RowAccountingPanel report={previewReport} />

            {previewReport.sheets_detected.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
                    Algılanan Excel Sayfaları ({previewReport.sheets_detected.length} Sekme)
                  </span>
                  {selectedSheet && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSheet('');
                        previewMutation.mutate({ file: pendingFile, sourceType: uploadType });
                      }}
                      className="text-[11px] font-semibold text-[var(--accent-ink)] hover:underline"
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
                      className={`text-left px-3 py-2.5 rounded-lg border text-xs transition ${
                        sh.processed
                          ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--text-primary)]'
                          : 'bg-[var(--bg-surface)] border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold truncate">{sh.sheet_name}</span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">
                          {sh.row_count} satır
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--accent-ink)] mt-0.5 truncate">
                        → {sh.detected_label_tr}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {previewReport.column_mappings.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                  <Columns className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
                  Algılanan Başlıklar ve Eşleşme Güveni ({previewReport.column_mappings.length})
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                  {previewReport.column_mappings.map((cm) => {
                    const isExact = cm.match_type === 'EXACT';
                    return (
                      <div
                        key={cm.raw_header}
                        className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-default)] flex flex-col gap-1 text-xs"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-mono font-semibold text-[var(--text-primary)] truncate">
                            {cm.raw_header}
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-semibold shrink-0 ${
                              isExact ? 'badge-normal' : 'badge-cng'
                            }`}
                          >
                            %{Math.round(cm.confidence * 100)}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1 truncate">
                          <ArrowRight className="w-3 h-3 shrink-0" />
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
          <div className="space-y-3 animate-scene-in">
            <div className="badge-normal px-4 py-3 rounded-lg text-xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  <strong>{committedReport.file_name}</strong> başarıyla aktarıldı:{' '}
                  <strong>
                    +{committedReport.inserted_count.toLocaleString('tr-TR')} yeni kayıt
                  </strong>
                  ,{' '}
                  <strong>
                    {committedReport.updated_count.toLocaleString('tr-TR')} güncellenen kayıt
                  </strong>
                  .
                </span>
              </div>
              <button
                type="button"
                onClick={() => setCommittedReport(null)}
                className="font-semibold underline"
              >
                Tamam
              </button>
            </div>

            <RowAccountingPanel report={committedReport} />
          </div>
        )}
      </div>

      {/* Plaka Mutabakat Günlüğü (Açıldığında) */}
      {showReconciliation && (
        <div
          data-testid="datacenter-reconciliation-panel"
          className="surface-card p-5 space-y-3 animate-scene-in"
        >
          <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-ink)] flex items-center gap-2">
            <GitMerge className="w-4 h-4" /> Plaka ve Garaj Mutabakat Günlüğü (
            {reconciliationQuery.data?.total ?? 0})
          </h4>
          {(reconciliationQuery.data?.items.length ?? 0) === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">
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

      {/* Kayıtlı Filo Envanteri Arama ve Liste */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-[var(--text-primary)]">
            Kayıtlı Filo Envanteri ({totalVehicles.toLocaleString('tr-TR')} Otobüs)
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-60">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Plaka veya garaj ara..."
                className="w-full control-input pl-8 pr-3 py-1.5 text-xs focus:outline-none"
              />
            </div>

            {(['ALL', 'CNG', 'DIESEL'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFuelFilter(f)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                  fuelFilter === f
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] border-[var(--accent-primary)]'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-default)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {f === 'ALL' ? 'Tümü' : f === 'CNG' ? 'CNG' : 'Motorin'}
              </button>
            ))}
          </div>
        </div>

        {totalVehicles === 0 && !vehiclesQuery.isLoading ? (
          <div className="surface-card p-10 text-center space-y-3">
            <p className="text-sm text-[var(--text-secondary)]">
              Henüz sisteme araç veya ikmal verisi yüklenmedi.
            </p>
            <button
              type="button"
              onClick={() => seedInitialMutation.mutate()}
              className="btn-secondary"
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

      {/* Karantina / Sayaç İzolasyonu Denetim Tablosu */}
      {totalQuarantine > 0 && (
        <div className="surface-card overflow-hidden">
          <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs font-semibold text-[var(--status-warning-fg)]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Ayıklanan / Sayaç Korumasına Alınan Satırlar (
                {totalQuarantine.toLocaleString('tr-TR')})
              </span>
            </div>
            <button
              type="button"
              data-testid="quarantine-detail-inspect-btn"
              onClick={() => setShowQuarantine((s) => !s)}
              className="btn-secondary"
            >
              <Eye className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
              <span>{showQuarantine ? 'Listeyi Gizle' : 'Detaylı İncele'}</span>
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

      {/* Kalıcı Son Aktarım ve Denetim Geçmişi */}
      <div className="surface-card p-5 space-y-3" data-testid="ingestion-batches-table">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Clock className="w-4 h-4 text-[var(--accent-ink)]" />
            Son Aktarım ve Denetim Geçmişi ({batches.length})
          </h3>
        </div>
        {batches.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            Henüz tamamlanmış dosya aktarımı bulunmuyor.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[var(--text-muted)] border-b border-[var(--border-default)]">
                <tr>
                  <th className="py-2 pr-3">Dosya Adı</th>
                  <th className="py-2 pr-3">Tarih</th>
                  <th className="py-2 pr-3 text-right">Toplam</th>
                  <th className="py-2 pr-3 text-right">Geçerli</th>
                  <th className="py-2 pr-3 text-right">Mükerrer</th>
                  <th className="py-2 pr-3 text-right">Karantina</th>
                  <th className="py-2 pr-3">Durum</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {batches.map((b) => (
                  <tr key={b.id} className="text-[var(--text-primary)]">
                    <td className="py-2 pr-3 font-medium">{b.file_name}</td>
                    <td className="py-2 pr-3 font-mono text-[var(--text-muted)]">
                      {new Date(b.ingested_at).toLocaleString('tr-TR')}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums">
                      {b.total_rows.toLocaleString('tr-TR')}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-[var(--status-normal-fg)]">
                      {b.valid_rows.toLocaleString('tr-TR')}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-[var(--text-muted)]">
                      {b.duplicate_rows_skipped.toLocaleString('tr-TR')}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-[var(--status-warning-fg)]">
                      {b.quarantined_rows.toLocaleString('tr-TR')}
                    </td>
                    <td className="py-2 pr-3">
                      <span className="badge-normal px-2 py-0.5 rounded text-[10px] font-semibold">
                        {b.status === 'COMPLETED' ? 'Tamamlandı' : b.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
