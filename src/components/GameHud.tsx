import React, { useState } from 'react';
import { BuildTool, OverlayMode, RenderTelemetry } from '../rendering/CityRenderer';
import { ZoneType } from '../simulation/core';
import { FACILITY_CATALOG, FacilityType } from '../simulation/utilitiesAndServices';

export type GameScreenMode = 'title' | 'playing' | 'paused';

interface GameHudProps {
  mode: GameScreenMode;
  telemetry: RenderTelemetry;
  activeTool: BuildTool;
  overlayMode: OverlayMode;
  nightAmount: number;
  autoGrowth: boolean;
  dockCollapsed: boolean;
  undoCount: number;
  hasSave: boolean;
  saveStatus: string | null;
  onStart: () => void;
  onResume: () => void;
  onPause: () => void;
  onReturnTitle: () => void;
  onResetCamera: () => void;
  onSelectTool: (tool: BuildTool) => void;
  onOverlayChange: (mode: OverlayMode) => void;
  onServiceBudgetChange: (pct: number) => void;
  onTaxChange: (zone: ZoneType, pct: number) => void;
  onSimSpeedChange: (mult: number) => void;
  onTriggerFire: () => void;
  onNightChange: (val: number) => void;
  onToggleAutoGrowth: () => void;
  onGrowStep: () => void;
  onZoomPreset: (z: number) => void;
  onUndo: () => void;
  onToggleDock: () => void;
  onSaveNow: () => void;
  onLoadSave: () => void;
  onNewCity: () => void;
}

const TOOL_ITEMS: { id: BuildTool; label: string; keyHint: string; costLabel?: string; accentClass?: string }[] = [
  { id: 'inspect', label: 'สำรวจ', keyHint: '1' },
  { id: 'road', label: 'ถนน', keyHint: '2', costLabel: '$15' },
  { id: 'zoneR', label: 'โซน R', keyHint: '3', costLabel: '$10', accentClass: 'text-emerald-400' },
  { id: 'zoneC', label: 'โซน C', keyHint: '4', costLabel: '$10', accentClass: 'text-sky-400' },
  { id: 'zoneI', label: 'โซน I', keyHint: '5', costLabel: '$10', accentClass: 'text-yellow-400' },
  { id: 'powerLine', label: 'เสาไฟ', keyHint: '6', costLabel: '$8' },
  { id: 'bulldoze', label: 'ทุบ', keyHint: '7', costLabel: '$5' },
];

const FACILITY_ITEMS: FacilityType[] = [
  'coalPlant',
  'windTurbine',
  'waterPump',
  'sewagePlant',
  'fireStation',
  'policeStation',
  'hospital',
  'school',
];

const OVERLAY_OPTIONS: { value: OverlayMode; label: string }[] = [
  { value: 'none', label: 'เลเยอร์: ปิด' },
  { value: 'zones', label: 'เลเยอร์: โซน' },
  { value: 'traffic', label: 'เลเยอร์: จราจร' },
  { value: 'power', label: 'เลเยอร์: ไฟฟ้า' },
  { value: 'water', label: 'เลเยอร์: น้ำประปา' },
  { value: 'pollution', label: 'เลเยอร์: มลพิษ' },
  { value: 'crime', label: 'เลเยอร์: อาชญากรรม' },
  { value: 'fire', label: 'เลเยอร์: ดับเพลิง' },
  { value: 'police', label: 'เลเยอร์: ตำรวจ' },
  { value: 'health', label: 'เลเยอร์: สาธารณสุข' },
  { value: 'education', label: 'เลเยอร์: การศึกษา' },
];

function getToolCostSummary(tool: BuildTool): string | null {
  if (tool === 'inspect') return null;
  if (tool === 'road') return 'ถนน · $15 / ช่อง (ลากเพื่อสร้าง)';
  if (tool === 'zoneR') return 'โซนที่อยู่อาศัย (R) · $10 / ช่อง (ลากเพื่อระบาย)';
  if (tool === 'zoneC') return 'โซนพาณิชย์ (C) · $10 / ช่อง (ลากเพื่อระบาย)';
  if (tool === 'zoneI') return 'โซนอุตสาหกรรม (I) · $10 / ช่อง (ลากเพื่อระบาย)';
  if (tool === 'powerLine') return 'เสาไฟฟ้า · $8 / ช่อง (แตะเพื่อวาง)';
  if (tool === 'bulldoze') return 'ทุบทำลาย · $5 / ช่อง (ลากเพื่อรื้อถอน)';
  if (tool in FACILITY_CATALOG) {
    const spec = FACILITY_CATALOG[tool as FacilityType];
    const cap =
      spec.powerMW > 0
        ? ` · +${spec.powerMW} MW`
        : spec.waterCapacity > 0
          ? ` · +${spec.waterCapacity} น้ำ`
          : spec.sewageCapacity > 0
            ? ` · +${spec.sewageCapacity} บำบัด`
            : spec.serviceRadius
              ? ` · รัศมี ${spec.serviceRadius}`
              : '';
    return `${spec.label} (${spec.width}×${spec.depth}) · ราคา $${spec.cost}${cap}`;
  }
  return null;
}

export const GameHud: React.FC<GameHudProps> = ({
  mode,
  telemetry,
  activeTool,
  overlayMode,
  nightAmount,
  autoGrowth,
  dockCollapsed,
  undoCount,
  hasSave,
  saveStatus,
  onStart,
  onResume,
  onPause,
  onReturnTitle,
  onResetCamera,
  onSelectTool,
  onOverlayChange,
  onServiceBudgetChange,
  onTaxChange,
  onSimSpeedChange,
  onTriggerFire,
  onNightChange,
  onToggleAutoGrowth,
  onGrowStep,
  onZoomPreset,
  onUndo,
  onToggleDock,
  onSaveNow,
  onLoadSave,
  onNewCity,
}) => {
  const [dockTab, setDockTab] = useState<'build' | 'utilities' | 'economy'>('build');
  const netSign = telemetry.netIncome >= 0 ? '+' : '';
  const happyPct = Math.round(telemetry.happiness * 100);
  const toolCostSummary = getToolCostSummary(activeTool);

  if (mode === 'title') {
    return (
      <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between safe-title-pad">
        <div className="max-w-lg pointer-events-auto">
          <div
            className="inline-flex items-center gap-3 px-4 py-3 rounded-xl border border-slate-200/15"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.84)' }}
          >
            <svg viewBox="0 0 40 40" className="w-10 h-10 shrink-0" aria-hidden="true">
              <rect x="4" y="18" width="8" height="18" rx="1" fill="#94a3b8" />
              <rect x="14" y="8" width="10" height="28" rx="1" fill="#38bdf8" />
              <rect x="26" y="14" width="9" height="22" rx="1" fill="#f59e0b" />
              <rect x="17" y="12" width="2" height="2" fill="#fef08a" />
              <rect x="20" y="12" width="2" height="2" fill="#fef08a" />
              <rect x="17" y="17" width="2" height="2" fill="#fef08a" />
              <rect x="20" y="22" width="2" height="2" fill="#fef08a" />
              <path d="M2 36 H38" stroke="#e2e8f0" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <div>
              <h1 className="font-display text-2xl md:text-3xl font-bold tracking-tight text-slate-50 leading-none">
                MetroCore 3D
              </h1>
              <p className="text-xs md:text-sm text-slate-300 mt-1.5">
                ผังเมือง 128×128 · ระบบไฟฟ้าและประปา · เซฟอัตโนมัติปลอดภัย
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              data-start="true"
              onClick={onStart}
              className="px-6 py-3 rounded-lg bg-amber-500 hover:bg-amber-400 active:bg-amber-600 text-slate-950 font-semibold text-base tracking-tight transition-colors cursor-pointer min-h-[48px]"
            >
              {hasSave ? 'เล่นเมืองต่อ' : 'เริ่มสร้างเมือง'}
            </button>
            {saveStatus && (
              <span
                data-testid="save-status"
                className="px-3 py-2 rounded-lg text-xs font-medium text-emerald-300 border border-emerald-400/30 bg-slate-900/80"
              >
                {saveStatus}
              </span>
            )}
          </div>
        </div>

        <p className="text-xs md:text-sm text-slate-100/90 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]">
          ลากเพื่อเลื่อนแผนที่ · ถ่างนิ้วเพื่อซูม · บิดเพื่อหมุน · วาดถนนและโซน · Esc พักเกม
        </p>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between">
      {/* Top Perimeter Bar (Safe-area aware, 48dp touch controls, RCI bars) */}
      <div className="flex flex-wrap items-start justify-between gap-2 safe-top-bar">
        <div
          className="px-3 py-2 rounded-lg border border-slate-200/15 text-slate-100 w-full sm:w-auto sm:flex-1 sm:min-w-[260px] sm:max-w-fit"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs md:text-sm">
            <span className="font-display font-semibold text-amber-400">MetroCore</span>

            <span className="font-mono-tabular">
              <span className="text-slate-400">$</span>
              <strong data-testid="funds">{telemetry.funds.toLocaleString()}</strong>
              <span
                data-testid="net-income"
                className={`ml-1 ${telemetry.netIncome >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
              >
                ({netSign}${telemetry.netIncome})
              </span>
            </span>

            <span className="font-mono-tabular">
              <span className="text-slate-400">ประชากร </span>
              <strong data-testid="population">{telemetry.population.toLocaleString()}</strong>
            </span>

            <span className="font-mono-tabular">
              <span className="text-slate-400">ความสุข </span>
              <strong
                data-testid="happiness"
                className={happyPct >= 65 ? 'text-emerald-300' : happyPct >= 40 ? 'text-amber-300' : 'text-rose-400'}
              >
                {happyPct}%
              </strong>
            </span>

            {/* RCI Demand Bars in Top Bar */}
            <div
              data-testid="rci-bars"
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-900/90 border border-slate-700/60"
              aria-label="ความต้องการ RCI"
            >
              {(
                [
                  { z: 'R', val: telemetry.demand.R, barBg: 'bg-emerald-400', labelCls: 'text-emerald-400', title: 'ที่อยู่อาศัย' },
                  { z: 'C', val: telemetry.demand.C, barBg: 'bg-sky-400', labelCls: 'text-sky-400', title: 'พาณิชย์' },
                  { z: 'I', val: telemetry.demand.I, barBg: 'bg-yellow-400', labelCls: 'text-yellow-400', title: 'อุตสาหกรรม' },
                ] as const
              ).map((item) => {
                const clamped = Math.max(-100, Math.min(100, item.val));
                const fillPct = Math.max(10, Math.round(Math.abs(clamped)));
                return (
                  <div key={item.z} className="flex items-center gap-1" title={`ความต้องการ${item.title}: ${Math.round(item.val)}`}>
                    <span className={`text-[10px] font-bold font-mono-tabular ${item.labelCls}`}>{item.z}</span>
                    <div className="w-2.5 h-3.5 bg-slate-800 rounded-xs overflow-hidden flex items-end">
                      <div
                        className={`w-full ${clamped >= 0 ? item.barBg : 'bg-rose-500'} transition-all duration-200`}
                        style={{ height: `${fillPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <span className="font-mono-tabular hidden lg:inline">
              <span className="text-slate-400">อาคาร </span>
              <strong data-testid="building-count">{telemetry.buildingCount}</strong>
            </span>

            <span className="font-mono-tabular hidden sm:inline" data-testid="power-summary">
              <span className={telemetry.blackoutCount > 0 ? 'text-rose-400' : 'text-amber-300'}>
                ไฟ {telemetry.powerDemandMW}/{telemetry.powerSupplyMW} MW
              </span>
            </span>

            <span className="font-mono-tabular hidden md:inline" data-testid="water-summary">
              <span className={telemetry.sewageOverflow > 0 ? 'text-orange-400' : 'text-sky-300'}>
                น้ำ {telemetry.waterUsed}/{telemetry.waterSupply}
                {telemetry.sewageOverflow > 0 ? ` (+${telemetry.sewageOverflow})` : ''}
              </span>
            </span>

            {telemetry.activeFireCount > 0 && (
              <span className="font-mono-tabular text-rose-400 font-semibold" data-testid="fire-alert">
                ไฟไหม้: {telemetry.activeFireCount}
              </span>
            )}

            {saveStatus && (
              <span data-testid="save-status" className="text-xs font-medium text-emerald-300">
                · {saveStatus}
              </span>
            )}
          </div>

          {telemetry.dragPreview && (
            <div className="mt-1 text-xs text-emerald-300 font-mono-tabular" data-testid="drag-preview">
              {telemetry.dragPreview.label} · {telemetry.dragPreview.width}×{telemetry.dragPreview.depth} ({telemetry.dragPreview.validTiles} ช่อง) · ${telemetry.dragPreview.cost}
            </div>
          )}
          {!telemetry.dragPreview && toolCostSummary && (
            <div className="mt-1 text-xs text-amber-200 font-mono-tabular" data-testid="tool-cost-preview">
              {toolCostSummary}
            </div>
          )}
          {!telemetry.dragPreview && !toolCostSummary && telemetry.selectedInfo && (
            <div className="mt-1 text-xs text-amber-300 font-mono-tabular" data-testid="selected-info">
              {telemetry.selectedInfo}
            </div>
          )}
        </div>

        {/* Top-Right Utility Controls (all >= 48dp touch targets) */}
        <div className="flex items-center justify-end gap-1.5 sm:gap-2 pointer-events-auto shrink-0 ml-auto">
          <select
            aria-label="เลเยอร์แผนที่"
            value={overlayMode}
            onChange={(e) => {
              e.currentTarget.blur();
              onOverlayChange(e.target.value as OverlayMode);
            }}
            className="min-h-[48px] px-2.5 rounded-lg border border-slate-200/15 text-xs font-medium text-slate-100 cursor-pointer outline-none"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.90)' }}
          >
            {OVERLAY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value} className="bg-slate-900 text-slate-100">
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            tabIndex={-1}
            data-testid="save-btn"
            aria-label="บันทึกเมือง"
            title="บันทึกเมือง"
            onClick={(e) => {
              e.currentTarget.blur();
              onSaveNow();
            }}
            className="min-w-[48px] min-h-[48px] px-3 rounded-lg border border-slate-200/15 flex items-center justify-center text-slate-100 hover:text-emerald-300 transition-colors cursor-pointer shrink-0 text-xs font-semibold"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
          >
            บันทึก
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label={nightAmount > 0.5 ? 'สลับเป็นกลางวัน' : 'สลับเป็นกลางคืน'}
            title="กลางวัน / กลางคืน [N]"
            onClick={(e) => {
              e.currentTarget.blur();
              onNightChange(nightAmount > 0.5 ? 0.12 : 0.92);
            }}
            className="min-w-[48px] min-h-[48px] rounded-lg border border-slate-200/15 flex items-center justify-center text-slate-100 hover:text-amber-300 transition-colors cursor-pointer shrink-0"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
          >
            {nightAmount > 0.5 ? (
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="รีเซ็ตกล้อง"
            title="รีเซ็ตกล้อง [R]"
            onClick={(e) => {
              e.currentTarget.blur();
              onResetCamera();
            }}
            className="min-w-[48px] min-h-[48px] rounded-lg border border-slate-200/15 hidden sm:flex items-center justify-center text-slate-100 hover:text-amber-300 transition-colors cursor-pointer shrink-0"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
              <path d="M3 3v5h5" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="พักเกม"
            title="พักเกม [P / Esc]"
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            className="min-w-[48px] min-h-[48px] rounded-lg border border-slate-200/15 flex items-center justify-center text-slate-100 hover:text-amber-300 transition-colors cursor-pointer shrink-0"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor">
              <rect x="6" y="5" width="4" height="14" rx="1" />
              <rect x="14" y="5" width="4" height="14" rx="1" />
            </svg>
          </button>
        </div>
      </div>

      {/* Collapsible Bottom Control Dock (Safe-area padded, 48dp touch targets) */}
      <div className="flex flex-col items-center safe-bottom-bar">
        <div
          className={`w-full max-w-[960px] transition-transform duration-200 ease-out pointer-events-auto ${
            dockCollapsed ? 'translate-y-[calc(100%-34px)]' : 'translate-y-0'
          }`}
        >
          <div className="flex justify-center">
            <button
              type="button"
              onClick={onToggleDock}
              aria-label={dockCollapsed ? 'แสดงแผงควบคุม' : 'ซ่อนแผงควบคุม'}
              className="px-4 py-1.5 rounded-t-lg border border-b-0 border-slate-200/15 text-xs font-medium text-slate-200 hover:text-amber-300 cursor-pointer min-h-[34px]"
              style={{ backgroundColor: 'rgba(15, 23, 42, 0.90)' }}
            >
              {dockCollapsed ? '▴ แสดงแผงควบคุม [H]' : '▾ ซ่อนแผงควบคุม [H]'}
            </button>
          </div>

          <div
            className="rounded-xl border border-slate-200/15 p-2 sm:p-2.5 [@media(max-height:460px)]:p-1.5 flex flex-col gap-1.5"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.92)' }}
          >
            {/* Dock Category Switcher + Undo */}
            <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-200/10">
              <div className="flex items-center gap-1 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setDockTab('build')}
                  className={`min-h-[48px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    dockTab === 'build'
                      ? 'bg-slate-700 text-amber-300'
                      : 'text-slate-300 hover:bg-slate-800/80'
                  }`}
                >
                  <span className="sm:hidden">โซน</span>
                  <span className="hidden sm:inline">ถนนและโซน</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDockTab('utilities')}
                  className={`min-h-[48px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    dockTab === 'utilities'
                      ? 'bg-slate-700 text-sky-300'
                      : 'text-slate-300 hover:bg-slate-800/80'
                  }`}
                >
                  <span className="sm:hidden">บริการ</span>
                  <span className="hidden sm:inline">ไฟฟ้า น้ำ และบริการ</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDockTab('economy')}
                  className={`min-h-[48px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    dockTab === 'economy'
                      ? 'bg-slate-700 text-emerald-300'
                      : 'text-slate-300 hover:bg-slate-800/80'
                  }`}
                >
                  <span className="sm:hidden">เศรษฐกิจ</span>
                  <span className="hidden sm:inline">เศรษฐกิจและภาษี</span>
                </button>
              </div>

              <button
                type="button"
                data-testid="undo-btn"
                onClick={onUndo}
                disabled={undoCount === 0}
                className="min-h-[48px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 bg-slate-800/90 text-slate-100 hover:bg-slate-700/90 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                ย้อนกลับ ({undoCount})
              </button>
            </div>

            {dockTab === 'build' ? (
              <>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {TOOL_ITEMS.map((t) => {
                    const active = activeTool === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        data-tool={t.id}
                        onClick={() => onSelectTool(t.id)}
                        className={`min-h-[48px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-500 text-slate-950 font-semibold'
                            : 'bg-slate-800/85 text-slate-200 hover:bg-slate-700/85'
                        }`}
                      >
                        <span className={!active ? t.accentClass : undefined}>{t.label}</span>{' '}
                        {t.costLabel && (
                          <span className={`font-mono-tabular ${active ? 'opacity-80' : 'text-slate-400'}`}>
                            {t.costLabel}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/10 [@media(max-height:460px)]:hidden">
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={onToggleAutoGrowth}
                      className={`min-h-[48px] px-3 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                        autoGrowth
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                          : 'bg-slate-800/80 text-slate-300'
                      }`}
                    >
                      เติบโตอัตโนมัติ: {autoGrowth ? 'เปิด' : 'ปิด'}
                    </button>
                    <button
                      type="button"
                      onClick={onGrowStep}
                      className="min-h-[48px] px-3 rounded-lg text-xs font-medium bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 whitespace-nowrap cursor-pointer"
                    >
                      เร่งเติบโต
                    </button>
                  </div>

                  <div className="flex items-center gap-2 min-w-[150px] flex-1">
                    <label htmlFor="night-slider" className="text-xs text-slate-300 whitespace-nowrap shrink-0">
                      กลางวัน/คืน
                    </label>
                    <input
                      id="night-slider"
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={nightAmount}
                      onChange={(e) => onNightChange(parseFloat(e.target.value))}
                      className="metro-slider flex-1 min-w-[60px]"
                    />
                    <span className="text-xs font-mono-tabular text-slate-300 w-9 text-right">
                      {Math.round(nightAmount * 100)}%
                    </span>
                  </div>

                  <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                    <span className="text-xs text-slate-400 mr-1 whitespace-nowrap">ซูม:</span>
                    <button
                      type="button"
                      data-zoom="close"
                      onClick={() => onZoomPreset(0.14)}
                      className="min-h-[48px] px-2.5 rounded-lg text-xs bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 whitespace-nowrap cursor-pointer"
                    >
                      ใกล้
                    </button>
                    <button
                      type="button"
                      data-zoom="mid"
                      onClick={() => onZoomPreset(0.35)}
                      className="min-h-[48px] px-2.5 rounded-lg text-xs bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 whitespace-nowrap cursor-pointer"
                    >
                      กลาง
                    </button>
                    <button
                      type="button"
                      data-zoom="far"
                      onClick={() => onZoomPreset(0.72)}
                      className="min-h-[48px] px-2.5 rounded-lg text-xs bg-slate-800/80 hover:bg-slate-700/80 text-slate-200 whitespace-nowrap cursor-pointer"
                    >
                      ไกล
                    </button>
                  </div>
                </div>
              </>
            ) : dockTab === 'utilities' ? (
              <>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {FACILITY_ITEMS.map((ft) => {
                    const spec = FACILITY_CATALOG[ft];
                    const active = activeTool === ft;
                    return (
                      <button
                        key={ft}
                        type="button"
                        data-tool={ft}
                        onClick={() => onSelectTool(ft)}
                        className={`min-h-[48px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          active
                            ? 'bg-sky-400 text-slate-950 font-semibold'
                            : 'bg-slate-800/85 text-slate-200 hover:bg-slate-700/85'
                        }`}
                      >
                        {spec.shortLabel}{' '}
                        <span className="opacity-75 font-mono-tabular">${spec.cost}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-slate-200/10 [@media(max-height:460px)]:hidden">
                  <div className="flex items-center gap-2 min-w-[180px] flex-1">
                    <label htmlFor="budget-slider" className="text-xs text-slate-300 whitespace-nowrap shrink-0">
                      งบบริการ
                    </label>
                    <input
                      id="budget-slider"
                      type="range"
                      min={50}
                      max={150}
                      step={10}
                      value={telemetry.serviceBudgetPct}
                      onChange={(e) => onServiceBudgetChange(parseInt(e.target.value, 10))}
                      className="metro-slider flex-1 min-w-[70px]"
                    />
                    <span className="text-xs font-mono-tabular text-slate-300 w-11 text-right">
                      {telemetry.serviceBudgetPct}%
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-xs font-mono-tabular text-slate-300">
                    <span>
                      น้ำเสีย {telemetry.sewageProduced}/{telemetry.sewageCapacity} kL
                    </span>
                    <button
                      type="button"
                      onClick={onTriggerFire}
                      className="min-h-[48px] px-3 rounded-lg text-xs font-medium bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 border border-rose-400/40 whitespace-nowrap cursor-pointer"
                    >
                      จำลองไฟไหม้
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-400">ความต้องการ:</span>
                    {(
                      [
                        { z: 'R', val: telemetry.demand.R, color: 'text-emerald-400' },
                        { z: 'C', val: telemetry.demand.C, color: 'text-sky-400' },
                        { z: 'I', val: telemetry.demand.I, color: 'text-yellow-400' },
                      ] as const
                    ).map((item) => (
                      <span
                        key={item.z}
                        data-testid={`demand-${item.z.toLowerCase()}`}
                        className={`font-mono-tabular font-semibold px-2 py-1 rounded bg-slate-800/80 ${item.color}`}
                      >
                        {item.z} {Math.round(item.val)}
                      </span>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular text-slate-300">
                    <span>
                      แรงงาน {telemetry.availableWorkers.toLocaleString()} / งาน {telemetry.totalJobs.toLocaleString()}
                    </span>
                    <span>
                      สินค้า {telemetry.goodsProduced}/{telemetry.goodsDemanded} ({Math.round(telemetry.retailFulfillment * 100)}%)
                    </span>
                    <span>
                      ภาษี +${telemetry.taxIncome} / ค่าบำรุง -${telemetry.upkeepCost}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1.5 border-t border-slate-200/10">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 flex-1 min-w-[220px]">
                    {(
                      [
                        { zone: 'R' as ZoneType, id: 'tax-r', label: 'ภาษี R', color: 'text-emerald-300' },
                        { zone: 'C' as ZoneType, id: 'tax-c', label: 'ภาษี C', color: 'text-sky-300' },
                        { zone: 'I' as ZoneType, id: 'tax-i', label: 'ภาษี I', color: 'text-yellow-300' },
                      ]
                    ).map((item) => (
                      <div key={item.zone} className="flex items-center gap-2">
                        <label htmlFor={item.id} className={`text-xs whitespace-nowrap shrink-0 ${item.color}`}>
                          {item.label}
                        </label>
                        <input
                          id={item.id}
                          type="range"
                          min={0}
                          max={25}
                          step={1}
                          value={telemetry.taxes[item.zone]}
                          onChange={(e) => onTaxChange(item.zone, parseInt(e.target.value, 10))}
                          className="metro-slider flex-1 min-w-[60px]"
                        />
                        <span className="text-xs font-mono-tabular text-slate-200 w-8 text-right">
                          {telemetry.taxes[item.zone]}%
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={onToggleAutoGrowth}
                      className={`hidden [@media(max-height:460px)]:inline-flex items-center min-h-[48px] px-2.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                        autoGrowth
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                          : 'bg-slate-800/80 text-slate-300'
                      }`}
                    >
                      โต: {autoGrowth ? 'เปิด' : 'ปิด'}
                    </button>
                    <span className="text-xs text-slate-400 mr-0.5 whitespace-nowrap">ความเร็ว:</span>
                    {[1, 4, 8].map((mult) => (
                      <button
                        key={mult}
                        type="button"
                        onClick={() => onSimSpeedChange(mult)}
                        className={`min-h-[48px] min-w-[48px] px-2.5 rounded-lg text-xs font-mono-tabular cursor-pointer transition-colors ${
                          telemetry.simSpeedMultiplier === mult
                            ? 'bg-emerald-500 text-slate-950 font-semibold'
                            : 'bg-slate-800/80 hover:bg-slate-700/80 text-slate-200'
                        }`}
                      >
                        {mult}x
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Pause Modal */}
      {mode === 'paused' && (
        <div
          className="fixed inset-0 z-20 pointer-events-auto flex items-center justify-center safe-title-pad"
          style={{ backgroundColor: 'rgba(2, 6, 23, 0.72)' }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="พักเกม"
            className="w-full max-w-sm rounded-xl border border-slate-200/15 p-5 sm:p-6 text-slate-100 max-h-[90vh] overflow-y-auto"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.96)' }}
          >
            <h2 className="font-display text-xl font-bold text-slate-50">พักเกม</h2>
            <p className="text-sm text-slate-300 mt-1">
              ระบบบันทึกอัตโนมัติทุก 60 วินาทีและเมื่อพักเกม
            </p>

            <div className="grid grid-cols-3 gap-2 my-4 text-center border-y border-slate-200/10 py-3">
              <div>
                <div className="text-xs text-slate-400">อาคาร</div>
                <div className="font-mono-tabular text-base font-semibold">{telemetry.buildingCount}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">ประชากร</div>
                <div className="font-mono-tabular text-base font-semibold">{telemetry.population.toLocaleString()}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">เงินทุน</div>
                <div className="font-mono-tabular text-base font-semibold">${telemetry.funds.toLocaleString()}</div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={onResume}
                className="w-full min-h-[48px] rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm cursor-pointer"
              >
                เล่นต่อ
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="pause-save-btn"
                  onClick={onSaveNow}
                  className="min-h-[48px] rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm cursor-pointer"
                >
                  บันทึกเมือง
                </button>
                <button
                  type="button"
                  data-testid="pause-load-btn"
                  disabled={!hasSave}
                  onClick={() => {
                    onLoadSave();
                    onResume();
                  }}
                  className="min-h-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-100 font-medium text-sm cursor-pointer"
                >
                  โหลดเซฟ
                </button>
              </div>
              <button
                type="button"
                data-testid="new-city-btn"
                onClick={() => {
                  onNewCity();
                  onResume();
                }}
                className="w-full min-h-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium text-sm cursor-pointer"
              >
                สร้างเมืองใหม่
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetCamera();
                  onResume();
                }}
                className="w-full min-h-[48px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium text-sm cursor-pointer"
              >
                รีเซ็ตกล้องและเล่นต่อ
              </button>
              <button
                type="button"
                onClick={onReturnTitle}
                className="w-full min-h-[48px] rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 font-medium text-sm border border-slate-200/10 cursor-pointer"
              >
                กลับหน้าหลัก
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
