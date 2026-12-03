import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { CheckCircle2, AlertTriangle, GitMerge, Search } from 'lucide-react';
import { apiClient } from '../api/client';
import type { QuarantineItem, ReconciliationItem, VehicleItem } from '../api/types';
import { VirtualDataTable } from '../components/VirtualDataTable';
import { formatNumberTR } from '../lib/formatters';

export function DataGovernanceTab(): React.ReactElement {
  const [search, setSearch] = useState('');
  const [fuelFilter, setFuelFilter] = useState<'ALL' | 'CNG' | 'DIESEL'>('ALL');
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);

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
    queryFn: () => apiClient.getQuarantine({ search: search || undefined, limit: 300 }),
  });

  const reconQuery = useQuery({
    queryKey: ['reconciliation', onlyDuplicates],
    queryFn: () => apiClient.getReconciliation(onlyDuplicates),
  });

  const vehicleColumns = useMemo<ColumnDef<VehicleItem, unknown>[]>(
    () => [
      {
        accessorKey: 'plate_number',
        header: 'Plaka',
        cell: (info) => (
          <span className="font-mono font-semibold text-white">{String(info.getValue())}</span>
        ),
      },
      {
        accessorKey: 'fuel_type',
        header: 'Yakıt / Motor',
        cell: (info) => {
          const val = String(info.getValue());
          return (
            <span
              className={`text-xs font-semibold px-2 py-0.5 rounded border ${
                val === 'CNG'
                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
              }`}
            >
              {val === 'CNG' ? 'CNG (Karsan)' : 'Motorin (Mercedes)'}
            </span>
          );
        },
      },
      { accessorKey: 'body_type', header: 'Gövde Tipi' },
      { accessorKey: 'manufacture_year', header: 'Model Yılı' },
      { accessorKey: 'current_garage', header: 'Aktif Garaj' },
      {
        accessorKey: 'data_quality_score',
        header: 'Veri Kalite Skoru (0-100)',
        cell: (info) => {
          const score = Number(info.getValue());
          const color =
            score >= 95 ? 'text-emerald-400' : score >= 80 ? 'text-amber-300' : 'text-rose-400';
          return <span className={`font-mono font-bold ${color}`}>{formatNumberTR(score, 1)}</span>;
        },
      },
    ],
    []
  );

  const quarantineColumns = useMemo<ColumnDef<QuarantineItem, unknown>[]>(
    () => [
      {
        accessorKey: 'plate_hint',
        header: 'Plaka İpucu',
        cell: (info) => (
          <span className="font-mono text-slate-200">
            {String(info.getValue() ?? 'Bilinmiyor')}
          </span>
        ),
      },
      {
        accessorKey: 'severity',
        header: 'Durum',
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
              {sev === 'REJECTED' ? 'REDDEDİLDİ' : 'İZOLE UYARI'}
            </span>
          );
        },
      },
      {
        accessorKey: 'error_code',
        header: 'Kural Kodu',
        cell: (info) => <span className="font-mono text-xs">{String(info.getValue())}</span>,
      },
      {
        accessorKey: 'error_message_tr',
        header: 'Türkçe Karantina & Monotonluk Açıklaması',
        cell: (info) => (
          <span className="text-xs text-slate-300 line-clamp-2">{String(info.getValue())}</span>
        ),
      },
    ],
    []
  );

  const reconColumns = useMemo<ColumnDef<ReconciliationItem, unknown>[]>(
    () => [
      {
        accessorKey: 'plate_number',
        header: 'Plaka',
        cell: (info) => <span className="font-mono font-semibold">{String(info.getValue())}</span>,
      },
      { accessorKey: 'garage_name', header: 'Karne Garajı' },
      { accessorKey: 'period_label', header: 'Dönem' },
      {
        accessorKey: 'active_hours',
        header: 'Aktif Saat',
        cell: (info) => formatNumberTR(info.getValue() as number | null, 1),
      },
      {
        accessorKey: 'resolution_action',
        header: 'Mutabakat Kararı',
        cell: (info) => {
          const act = String(info.getValue());
          const isDup = act !== 'PRIMARY_SINGLE';
          return (
            <span
              className={`text-xs px-2 py-0.5 rounded border ${
                isDup
                  ? 'bg-purple-500/15 text-purple-300 border-purple-500/30'
                  : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'
              }`}
            >
              {act}
            </span>
          );
        },
      },
      {
        accessorKey: 'resolution_note_tr',
        header: 'Açıklama',
        cell: (info) => <span className="text-xs text-slate-300">{String(info.getValue())}</span>,
      },
    ],
    []
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/60 border border-slate-800 rounded-xl p-3.5">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Plaka, garaj veya hata koduna göre anında filtrele..."
            className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-emerald-500"
          />
        </div>
        <div className="flex items-center gap-2">
          {(['ALL', 'CNG', 'DIESEL'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFuelFilter(f)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                fuelFilter === f
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                  : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {f === 'ALL' ? 'Tüm Filo' : f === 'CNG' ? 'CNG (Karsan)' : 'Motorin (Mercedes)'}
            </button>
          ))}
        </div>
      </div>

      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            Tekilleştirilmiş Filo Envanteri ve 0-100 Veri Kalite Karnesi (
            {(vehiclesQuery.data?.total ?? 0).toLocaleString('tr-TR')} Araç)
          </h3>
        </div>
        <VirtualDataTable
          data={vehiclesQuery.data?.items ?? []}
          columns={vehicleColumns}
          heightPx={340}
          emptyMessage="Henüz araç verisi yüklenmedi. Üst menüden referans veriyi veya CSV/Excel dosyanızı yükleyin."
        />
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              Karantina & Sayaç Monotonluk İzolasyon Günlüğü (
              {(quarantineQuery.data?.total ?? 0).toLocaleString('tr-TR')})
            </h3>
          </div>
          <VirtualDataTable
            data={quarantineQuery.data?.items ?? []}
            columns={quarantineColumns}
            heightPx={300}
            emptyMessage="Karantinaya alınan bozuk veya geri giden sayaç kaydı bulunmuyor."
          />
        </section>

        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
              <GitMerge className="w-4 h-4 text-purple-400" />
              22/20 Karne & Mükerrer Plaka Mutabakat Kayıtları
            </h3>
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyDuplicates}
                onChange={(e) => setOnlyDuplicates(e.target.checked)}
                className="rounded border-slate-700 bg-slate-900"
              />
              Yalnızca mükerrer plakalar
            </label>
          </div>
          <VirtualDataTable
            data={reconQuery.data?.items ?? []}
            columns={reconColumns}
            heightPx={300}
            emptyMessage="Mutabakat kaydı bulunamadı."
          />
        </section>
      </div>
    </div>
  );
}
