import { useCallback, useEffect, useRef, useState } from 'react';
import { BuildTool, CityRenderer, OverlayMode, RenderTelemetry } from './rendering/CityRenderer';
import { SimulationCore, TOTAL_CHUNKS, ZoneType } from './simulation/core';
import {
  AtomicSaveManager,
  CitySaveSnapshot,
  captureCitySnapshot,
  hydrateSimulationFromSnapshot,
} from './simulation/saveSystem';
import { GameHud, GameScreenMode } from './components/GameHud';

const INITIAL_TELEMETRY: RenderTelemetry = {
  buildingCount: 500,
  visibleChunks: 0,
  totalChunks: TOTAL_CHUNKS,
  shadowMode: 'real',
  realShadowPassActive: true,
  zoomZ: 0.42,
  lodCounts: [0, 0, 0],
  drawCalls: 0,
  fps: 60,
  funds: 25000,
  demand: { R: 32, C: 28, I: 18 },
  powerSupplyMW: 640,
  powerDemandMW: 500,
  blackoutCount: 0,
  waterSupply: 560,
  waterUsed: 250,
  sewageProduced: 200,
  sewageCapacity: 360,
  sewageOverflow: 0,
  activeFireCount: 0,
  serviceBudgetPct: 100,
  population: 10000,
  availableWorkers: 5500,
  totalJobs: 4500,
  goodsProduced: 3600,
  goodsDemanded: 3500,
  retailFulfillment: 1,
  happiness: 0.78,
  taxes: { R: 9, C: 9, I: 9 },
  taxIncome: 820,
  upkeepCost: 420,
  netIncome: 400,
  avgTrafficLoad: 42,
  simSpeedMultiplier: 1,
  constructingCount: 0,
  abandonedCount: 0,
  selectedInfo: null,
  dragPreview: null,
};

function getInitialMode(): GameScreenMode {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      return 'playing';
    }
  }
  return 'title';
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<CityRenderer | null>(null);
  const simRef = useRef<SimulationCore | null>(null);
  const saveManagerRef = useRef<AtomicSaveManager>(new AtomicSaveManager());
  const initialCitySnapshotRef = useRef<CitySaveSnapshot | null>(null);
  const statusTimerRef = useRef<number>(0);

  const [mode, setMode] = useState<GameScreenMode>(getInitialMode);
  const modeRef = useRef<GameScreenMode>(mode);
  const [telemetry, setTelemetry] = useState<RenderTelemetry>(INITIAL_TELEMETRY);
  const [activeTool, setActiveTool] = useState<BuildTool>('inspect');
  const [overlayMode, setOverlayMode] = useState<OverlayMode>('none');
  const [nightAmount, setNightAmount] = useState<number>(0.15);
  const [autoGrowth, setAutoGrowth] = useState<boolean>(true);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [undoCount, setUndoCount] = useState<number>(0);
  const [hasSave, setHasSave] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  const flashSaveStatus = useCallback((msg: string) => {
    setSaveStatus(msg);
    clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      setSaveStatus(null);
    }, 3500);
  }, []);

  const triggerSave = useCallback(
    async (label = 'บันทึกแล้ว') => {
      const sim = simRef.current;
      if (!sim) return;
      try {
        const res = await saveManagerRef.current.saveAtomic(sim);
        if (res.ok) {
          setHasSave(true);
          const kb = Math.max(1, Math.round(res.byteLength / 1024));
          flashSaveStatus(`${label} (${kb} KB)`);
        }
      } catch {
        flashSaveStatus('บันทึกไม่สำเร็จ');
      }
    },
    [flashSaveStatus],
  );

  const handleLoadSave = useCallback(async () => {
    const sim = simRef.current;
    const renderer = rendererRef.current;
    if (!sim || !renderer) return;
    const res = await saveManagerRef.current.loadSafe(sim);
    if (res.ok) {
      renderer.reloadVisualsFromSim();
      setUndoCount(sim.undoAvailableCount);
      setHasSave(true);
      flashSaveStatus(res.source === 'bak' ? 'กู้คืนจากไฟล์สำรอง' : 'โหลดเมืองสำเร็จ');
    } else {
      flashSaveStatus('ไม่พบไฟล์เซฟ');
    }
  }, [flashSaveStatus]);

  const handleNewCity = useCallback(() => {
    const sim = simRef.current;
    const renderer = rendererRef.current;
    const template = initialCitySnapshotRef.current;
    if (!sim || !renderer || !template) return;
    hydrateSimulationFromSnapshot(sim, template);
    renderer.reloadVisualsFromSim();
    renderer.resetCamera();
    setUndoCount(0);
    flashSaveStatus('เริ่มเมืองใหม่แล้ว');
  }, [flashSaveStatus]);

  useEffect(() => {
    modeRef.current = mode;
    document.body.dataset.state = mode;
    rendererRef.current?.setMode(mode);
  }, [mode]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let cancelled = false;
    const sim = new SimulationCore();
    simRef.current = sim;
    initialCitySnapshotRef.current = captureCitySnapshot(sim);

    const unsubStats = sim.events.onStatsUpdated(() => {
      setUndoCount(sim.undoAvailableCount);
    });

    const cityRenderer = new CityRenderer({
      container,
      sim,
      initialMode: modeRef.current,
      onTelemetry: (t) => {
        setTelemetry(t);
        setUndoCount(sim.undoAvailableCount);
      },
    });
    rendererRef.current = cityRenderer;

    // Auto-restore saved city on boot if present (unless ?fresh=1)
    const params = new URLSearchParams(window.location.search);
    if (params.get('fresh') !== '1') {
      void (async () => {
        const exists = await saveManagerRef.current.hasSavedCity();
        if (cancelled || !exists) return;
        const res = await saveManagerRef.current.loadSafe(sim);
        if (cancelled || !res.ok) return;
        setHasSave(true);
        cityRenderer.reloadVisualsFromSim();
        setUndoCount(sim.undoAvailableCount);
        flashSaveStatus(res.source === 'bak' ? 'กู้คืนจากไฟล์สำรอง' : 'โหลดเมืองสำเร็จ');
      })();
    }

    return () => {
      cancelled = true;
      clearTimeout(statusTimerRef.current);
      unsubStats();
      cityRenderer.dispose();
      rendererRef.current = null;
      simRef.current = null;
    };
  }, [flashSaveStatus]);

  // Spec 05 §5: Auto-save every 60 seconds + when app is paused / backgrounded
  useEffect(() => {
    const autoSaveInterval = window.setInterval(() => {
      if (modeRef.current === 'playing') {
        void triggerSave('บันทึกอัตโนมัติ');
      }
    }, 60_000);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && modeRef.current === 'playing') {
        void triggerSave('บันทึกอัตโนมัติ');
      }
    };
    const onPageHide = () => {
      if (modeRef.current === 'playing') {
        void triggerSave('บันทึกอัตโนมัติ');
      }
    };
    const onWindowBlur = () => {
      if (modeRef.current === 'playing') {
        void triggerSave('บันทึกอัตโนมัติ');
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      clearInterval(autoSaveInterval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [triggerSave]);

  const handleStart = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    try {
      const ori = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
      void ori?.lock?.('landscape')?.catch(() => {});
    } catch {
      // Orientation lock is enforced natively on Android APK via AndroidManifest
    }
    document.body.dataset.state = 'playing';
    setMode('playing');
  }, []);

  const handlePause = useCallback(() => {
    document.body.dataset.state = 'paused';
    setMode('paused');
    void triggerSave('บันทึกแล้ว');
  }, [triggerSave]);

  const handleResume = useCallback(() => {
    document.body.dataset.state = 'playing';
    setMode('playing');
  }, []);

  const handleReturnTitle = useCallback(() => {
    void triggerSave('บันทึกแล้ว');
    document.body.dataset.state = 'title';
    setMode('title');
  }, [triggerSave]);

  const handleSelectTool = useCallback((tool: BuildTool) => {
    setActiveTool(tool);
    rendererRef.current?.setTool(tool);
  }, []);

  const handleOverlayChange = useCallback((nextMode: OverlayMode) => {
    setOverlayMode(nextMode);
    rendererRef.current?.setOverlayMode(nextMode);
  }, []);

  const handleServiceBudgetChange = useCallback((pct: number) => {
    rendererRef.current?.setServiceBudget(pct);
  }, []);

  const handleTaxChange = useCallback((zone: ZoneType, pct: number) => {
    rendererRef.current?.setTaxRate(zone, pct);
  }, []);

  const handleSimSpeedChange = useCallback((mult: number) => {
    rendererRef.current?.setSimSpeed(mult);
  }, []);

  const handleTriggerFire = useCallback(() => {
    rendererRef.current?.triggerFireIncident();
  }, []);

  const handleNightChange = useCallback((val: number) => {
    setNightAmount(val);
    rendererRef.current?.setNightAmount(val);
  }, []);

  const handleToggleAutoGrowth = useCallback(() => {
    setAutoGrowth((prev) => {
      const next = !prev;
      rendererRef.current?.setAutoGrowthEnabled(next);
      return next;
    });
  }, []);

  const handleGrowStep = useCallback(() => {
    rendererRef.current?.triggerGrowthStep();
  }, []);

  const handleZoomPreset = useCallback((z: number) => {
    rendererRef.current?.setZoomNormalized(z);
  }, []);

  const handleResetCamera = useCallback(() => {
    rendererRef.current?.resetCamera();
  }, []);

  const handleUndo = useCallback(() => {
    if (rendererRef.current?.undoLastCommand() && simRef.current) {
      setUndoCount(simRef.current.undoAvailableCount);
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (modeRef.current === 'title') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          handleStart();
        }
        return;
      }

      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        if (modeRef.current === 'playing') handlePause();
        else if (modeRef.current === 'paused') handleResume();
        return;
      }

      if (modeRef.current !== 'playing') return;

      switch (e.code) {
        case 'Digit1':
          handleSelectTool('inspect');
          break;
        case 'Digit2':
          handleSelectTool('road');
          break;
        case 'Digit3':
          handleSelectTool('zoneR');
          break;
        case 'Digit4':
          handleSelectTool('zoneC');
          break;
        case 'Digit5':
          handleSelectTool('zoneI');
          break;
        case 'Digit6':
          handleSelectTool('powerLine');
          break;
        case 'Digit7':
          handleSelectTool('bulldoze');
          break;
        case 'KeyN':
          setNightAmount((prev) => {
            const next = prev > 0.5 ? 0.12 : 0.92;
            rendererRef.current?.setNightAmount(next);
            return next;
          });
          break;
        case 'KeyR':
          handleResetCamera();
          break;
        case 'KeyH':
          setDockCollapsed((prev) => !prev);
          break;
        case 'KeyS':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            void triggerSave('บันทึกแล้ว');
          }
          break;
        case 'KeyZ':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            handleUndo();
          } else {
            setOverlayMode((prev) => {
              const next: OverlayMode = prev === 'zones' ? 'none' : 'zones';
              rendererRef.current?.setOverlayMode(next);
              return next;
            });
          }
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleStart, handlePause, handleResume, handleSelectTool, handleResetCamera, handleUndo, triggerSave]);

  return (
    <main className="relative w-full h-full overflow-hidden bg-slate-950">
      <div
        ref={mountRef}
        data-testid="city-canvas-container"
        className="w-full h-full"
      />
      <GameHud
        mode={mode}
        telemetry={telemetry}
        activeTool={activeTool}
        overlayMode={overlayMode}
        nightAmount={nightAmount}
        autoGrowth={autoGrowth}
        dockCollapsed={dockCollapsed}
        undoCount={undoCount}
        hasSave={hasSave}
        saveStatus={saveStatus}
        onStart={handleStart}
        onResume={handleResume}
        onPause={handlePause}
        onReturnTitle={handleReturnTitle}
        onResetCamera={handleResetCamera}
        onSelectTool={handleSelectTool}
        onOverlayChange={handleOverlayChange}
        onServiceBudgetChange={handleServiceBudgetChange}
        onTaxChange={handleTaxChange}
        onSimSpeedChange={handleSimSpeedChange}
        onTriggerFire={handleTriggerFire}
        onNightChange={handleNightChange}
        onToggleAutoGrowth={handleToggleAutoGrowth}
        onGrowStep={handleGrowStep}
        onZoomPreset={handleZoomPreset}
        onUndo={handleUndo}
        onToggleDock={() => setDockCollapsed((prev) => !prev)}
        onSaveNow={() => void triggerSave('บันทึกแล้ว')}
        onLoadSave={() => void handleLoadSave()}
        onNewCity={handleNewCity}
      />
    </main>
  );
}
