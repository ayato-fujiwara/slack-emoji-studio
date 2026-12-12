import { AlertCircle, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { CanvasViewport } from './components/CanvasViewport';
import { CropEditorCanvas } from './components/CropEditorCanvas';
import { ExportToast } from './components/ExportToast';
import { InspectorDock } from './components/InspectorDock';
import { MaskEditorCanvas } from './components/MaskEditorCanvas';
import { MotionPresetDock } from './components/MotionPresetDock';
import {
  ONBOARDING_SEEN_KEY,
  OnboardingTour,
  type OnboardingPhase,
} from './components/OnboardingTour';
import { SpeedMatrixView } from './components/SpeedMatrixView';
import { TopBar } from './components/TopBar';
import { useEmojiStudio } from './hooks/useEmojiStudio';
import type { SampleId } from './lib/loaders';

function markOnboardingSeen() {
  try {
    localStorage.setItem(ONBOARDING_SEEN_KEY, '1');
  } catch {
    /* ignore storage errors */
  }
}

export function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [tourPhase, setTourPhase] = useState<OnboardingPhase>(() => {
    try {
      return localStorage.getItem(ONBOARDING_SEEN_KEY) === '1' ||
        localStorage.getItem('slack-emoji-studio:onboarding-v1') === '1'
        ? 'closed'
        : 'welcome';
    } catch {
      return 'welcome';
    }
  });
  const [tourStep, setTourStep] = useState(0);
  const [matrixBusy, setMatrixBusy] = useState(false);
  const {
    media,
    uncroppedBaseCanvas,
    rawBaseCanvas,
    prepared,
    settings,
    autoEmojiName,
    isCustomEmojiName,
    hasCustomDuration,
    setCustomEmojiName,
    resetEmojiNameToAuto,
    activeTab,
    setActiveTab,
    previewTheme,
    setPreviewTheme,
    sourceView,
    setSourceView,
    eyedropperActive,
    setEyedropperActive,
    pickBgColorFromHex,
    cropEditMode,
    isInitialCrop,
    openCropEditor,
    applyCrop,
    skipOrCancelCrop,
    clearCrop,
    maskEditMode,
    setMaskEditMode,
    hasOpaqueBg,
    cutoutMask,
    maskRevision,
    aiCutoutStatus,
    runAutoCutout,
    openMaskBrushEditor,
    pushMaskUndoSnapshot,
    notifyMaskMutated,
    undoMask,
    redoMask,
    invertMask,
    resetManualBrush,
    clearCutoutMask,
    canUndoMask,
    canRedoMask,
    loadingFile,
    loadError,
    dismissLoadError,
    gifResult,
    pngResult,
    isEncoding,
    encodeError,
    retryEncoding,
    isExportingZip,
    zipProgress,
    handleLoadFile,
    handleLoadDemo,
    updateSettings,
    selectAnimation,
    togglePsdLayer,
    hideLikelyPsdBackground,
    selectPdfPage,
    downloadPrimary,
    downloadStaticPng,
    downloadStarterZip,
    lastExport,
    dismissLastExport,
    notifyExportComplete,
  } = useEmojiStudio();

  const loadUserFile = useCallback(
    (file: File) => {
      if (tourPhase !== 'closed') {
        markOnboardingSeen();
        setTourPhase('closed');
      }
      return handleLoadFile(file);
    },
    [handleLoadFile, tourPhase],
  );

  const loadSample = useCallback(
    (sampleId?: SampleId) => {
      if (tourPhase !== 'closed') {
        markOnboardingSeen();
        setTourPhase('closed');
      }
      return handleLoadDemo(sampleId);
    },
    [handleLoadDemo, tourPhase],
  );

  // Transition pending sample tour into spotlight once sample media is ready
  useEffect(() => {
    if (tourPhase !== 'pending-sample') return;
    if (loadError) {
      setTourPhase('closed');
      return;
    }
    if (media && prepared && !cropEditMode && !maskEditMode) {
      setActiveTab('editor');
      setTourStep(0);
      setTourPhase('spotlight');
    }
  }, [
    tourPhase,
    media,
    prepared,
    cropEditMode,
    maskEditMode,
    loadError,
    setActiveTab,
  ]);

  // Global clipboard paste support (Ctrl+V / Cmd+V)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            loadUserFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [loadUserFile]);

  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) loadUserFile(file);
    e.target.value = '';
  };

  const handleGlobalDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!media) return;
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) loadUserFile(file);
  };

  const handleOpenHelp = () => {
    if (media) {
      setMaskEditMode(false);
      setActiveTab('editor');
      if (cropEditMode) {
        skipOrCancelCrop();
      }
      if (prepared && !cropEditMode) {
        setTourStep(0);
        setTourPhase('spotlight');
      } else {
        setTourPhase('pending-sample');
      }
    } else {
      setTourPhase('welcome');
    }
  };

  const handleStartSampleTour = () => {
    markOnboardingSeen();
    if (media) {
      setMaskEditMode(false);
      setActiveTab('editor');
      if (cropEditMode) {
        skipOrCancelCrop();
      }
      if (prepared && !cropEditMode) {
        setTourStep(0);
        setTourPhase('spotlight');
      } else {
        setTourPhase('pending-sample');
      }
    } else {
      setTourPhase('pending-sample');
      handleLoadDemo('shark-vector');
    }
  };

  const handleCloseTour = () => {
    markOnboardingSeen();
    setTourPhase('closed');
  };

  return (
    <div
      className="flex min-h-screen flex-col bg-[#0D0E10] text-[#E5E7EB] lg:h-screen lg:overflow-hidden"
      onDragOver={(e) => {
        if (media) e.preventDefault();
      }}
      onDrop={handleGlobalDrop}
    >
      <div
        className="flex min-h-0 flex-1 flex-col"
        inert={tourPhase === 'welcome' || tourPhase === 'spotlight'}
      >
      <input
        ref={fileInputRef}
        type="file"
        accept=".ai,.psd,.png,.jpg,.jpeg,.heic,.heif,.gif,.svg,.webp,.pdf,image/*,image/heic,image/heif,application/pdf"
        onChange={handleFileInput}
        className="hidden"
        aria-label="画像ファイルアップロード"
      />

      <TopBar
        media={media}
        settings={settings}
        autoEmojiName={autoEmojiName}
        isCustomEmojiName={isCustomEmojiName}
        activeTab={activeTab}
        cropEditMode={cropEditMode}
        isSourceEmpty={Boolean(prepared?.bbox.isEmpty)}
        encodeError={encodeError}
        zipProgress={zipProgress}
        onChangeTab={(tab) => {
          if (cropEditMode) skipOrCancelCrop();
          setMaskEditMode(false);
          setActiveTab(tab);
        }}
        onPickNewFile={openFilePicker}
        onLoadSample={loadSample}
        onOpenHelp={handleOpenHelp}
        onChangeEmojiName={setCustomEmojiName}
        onResetEmojiName={resetEmojiNameToAuto}
        gifResult={gifResult}
        pngResult={pngResult}
        isEncoding={isEncoding}
        processing={loadingFile || aiCutoutStatus.running || matrixBusy}
        isExportingZip={isExportingZip}
        onDownloadPrimary={downloadPrimary}
        onDownloadPng={downloadStaticPng}
        onDownloadZipPack={downloadStarterZip}
      />

      {lastExport && (
        <ExportToast exportInfo={lastExport} onClose={dismissLastExport} />
      )}

      {encodeError && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-[#7F1D1D] bg-[#2A1215] px-3 py-2 text-xs text-[#FCA5A5]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-[#F87171]" />
            <span className="break-words">{encodeError}</span>
          </div>
          <button
            type="button"
            onClick={retryEncoding}
            className="inline-flex h-6 shrink-0 items-center rounded-[2px] border border-[#991B1B] bg-[#451A1F] px-2.5 text-[11px] font-semibold text-white transition hover:bg-[#7F1D1D]"
          >
            再試行
          </button>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-[#7F1D1D] bg-[#2A1215] px-3 py-2 text-xs text-[#FCA5A5]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-[#F87171]" />
            <span className="break-words">{loadError}</span>
          </div>
          <button
            type="button"
            onClick={dismissLoadError}
            aria-label="エラーを閉じる"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] text-[#FCA5A5] transition hover:bg-[#451A1F] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!media ? (
        <CanvasViewport
          media={null}
          prepared={null}
          settings={settings}
          previewTheme={previewTheme}
          sourceView={sourceView}
          eyedropperActive={false}
          hasOpaqueBg={false}
          aiCutoutStatus={aiCutoutStatus}
          loadingFile={loadingFile}
          gifResult={null}
          pngResult={null}
          onChangeTheme={setPreviewTheme}
          onChangeSourceView={setSourceView}
          onOpenCropEditor={openCropEditor}
          onToggleEyedropper={setEyedropperActive}
          onPickBgColor={pickBgColorFromHex}
          onRunAutoCutout={runAutoCutout}
          onOpenMaskBrush={openMaskBrushEditor}
          onUpdateSettings={updateSettings}
          onFileSelected={loadUserFile}
          onPickNewFile={openFilePicker}
          onLoadSample={loadSample}
        />
      ) : cropEditMode && uncroppedBaseCanvas ? (
        <CropEditorCanvas
          media={media}
          uncroppedCanvas={uncroppedBaseCanvas}
          initialCropRect={settings.cropRect}
          isInitialCrop={isInitialCrop}
          onApplyCrop={applyCrop}
          onSkipOrCancel={skipOrCancelCrop}
          onSelectPdfPage={selectPdfPage}
        />
      ) : maskEditMode && rawBaseCanvas && cutoutMask ? (
        <MaskEditorCanvas
          rawBaseCanvas={rawBaseCanvas}
          cutoutMask={cutoutMask}
          maskRevision={maskRevision}
          settings={settings}
          canUndo={canUndoMask}
          canRedo={canRedoMask}
          onPushUndoSnapshot={() => pushMaskUndoSnapshot(false)}
          onMaskMutated={notifyMaskMutated}
          onUndo={undoMask}
          onRedo={redoMask}
          onInvertMask={invertMask}
          onResetManualBrush={resetManualBrush}
          onUpdateSettings={updateSettings}
          onExit={() => setMaskEditMode(false)}
        />
      ) : !prepared ? null : activeTab === 'editor' ? (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <MotionPresetDock
            media={media}
            prepared={prepared}
            settings={settings}
            previewTheme={previewTheme}
            hasCustomDuration={hasCustomDuration}
            onSelectAnimation={(anim) => {
              setMaskEditMode(false);
              selectAnimation(anim);
            }}
          />

          <CanvasViewport
            media={media}
            prepared={prepared}
            settings={settings}
            previewTheme={previewTheme}
            sourceView={sourceView}
            eyedropperActive={eyedropperActive}
            hasOpaqueBg={hasOpaqueBg}
            aiCutoutStatus={aiCutoutStatus}
            loadingFile={loadingFile}
            gifResult={gifResult}
            pngResult={pngResult}
            onChangeTheme={setPreviewTheme}
            onChangeSourceView={setSourceView}
            onOpenCropEditor={openCropEditor}
            onToggleEyedropper={setEyedropperActive}
            onPickBgColor={pickBgColorFromHex}
            onRunAutoCutout={runAutoCutout}
            onOpenMaskBrush={openMaskBrushEditor}
            onUpdateSettings={updateSettings}
            onFileSelected={loadUserFile}
            onPickNewFile={openFilePicker}
            onLoadSample={loadSample}
          />

          <InspectorDock
            media={media}
            settings={settings}
            autoEmojiName={autoEmojiName}
            isCustomEmojiName={isCustomEmojiName}
            gifResult={gifResult}
            eyedropperActive={eyedropperActive}
            maskEditMode={maskEditMode}
            cutoutMask={cutoutMask}
            aiCutoutStatus={aiCutoutStatus}
            onChangeEmojiName={setCustomEmojiName}
            onResetEmojiName={resetEmojiNameToAuto}
            onOpenCropEditor={openCropEditor}
            onClearCrop={clearCrop}
            onToggleEyedropper={setEyedropperActive}
            onRunAutoCutout={runAutoCutout}
            onToggleMaskEdit={() => {
              if (maskEditMode) setMaskEditMode(false);
              else openMaskBrushEditor();
            }}
            onClearCutoutMask={clearCutoutMask}
            onUpdateSettings={updateSettings}
            onTogglePsdLayer={togglePsdLayer}
            onHideLikelyPsdBackground={hideLikelyPsdBackground}
            onSelectPdfPage={selectPdfPage}
          />
        </div>
      ) : (
        <SpeedMatrixView
          media={media}
          processing={loadingFile || aiCutoutStatus.running || isExportingZip}
          onBusyChange={setMatrixBusy}
          prepared={prepared}
          settings={settings}
          previewTheme={previewTheme}
          onChangeTheme={setPreviewTheme}
          onPickSpeed={(dur) => {
            if (
              settings.animation === 'static' ||
              settings.animation === 'original'
            ) {
              selectAnimation('spin');
            }
            updateSettings({ durationSec: dur });
            setActiveTab('editor');
          }}
          onExportComplete={notifyExportComplete}
        />
      )}

      </div>

      <OnboardingTour
        phase={tourPhase}
        stepIndex={tourStep}
        onStepChange={setTourStep}
        onStartSampleTour={handleStartSampleTour}
        onClose={handleCloseTour}
      />
    </div>
  );
}

export default App;
