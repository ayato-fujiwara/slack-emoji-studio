import { useEffect, useRef, type ChangeEvent, type DragEvent } from 'react';
import { CanvasViewport } from './components/CanvasViewport';
import { InspectorDock } from './components/InspectorDock';
import { MotionPresetDock } from './components/MotionPresetDock';
import { SpeedMatrixView } from './components/SpeedMatrixView';
import { TopBar } from './components/TopBar';
import { useEmojiStudio } from './hooks/useEmojiStudio';

export function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const {
    media,
    prepared,
    settings,
    activeTab,
    setActiveTab,
    previewTheme,
    setPreviewTheme,
    eyedropperActive,
    setEyedropperActive,
    pickBgColorFromHex,
    loadingFile,
    loadError,
    gifResult,
    pngResult,
    isEncoding,
    isExportingZip,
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
  } = useEmojiStudio();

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
            handleLoadFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleLoadFile]);

  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleLoadFile(file);
    e.target.value = '';
  };

  const handleGlobalDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!media) return;
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) handleLoadFile(file);
  };

  return (
    <div
      className="flex min-h-screen flex-col bg-[#0D0E10] text-[#E5E7EB] lg:h-screen lg:overflow-hidden"
      onDragOver={(e) => {
        if (media) e.preventDefault();
      }}
      onDrop={handleGlobalDrop}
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
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        onPickNewFile={openFilePicker}
        onLoadSample={handleLoadDemo}
        onUpdateSettings={updateSettings}
        gifResult={gifResult}
        pngResult={pngResult}
        isEncoding={isEncoding}
        isExportingZip={isExportingZip}
        onDownloadPrimary={downloadPrimary}
        onDownloadPng={downloadStaticPng}
        onDownloadZipPack={downloadStarterZip}
      />

      {!media || !prepared ? (
        <CanvasViewport
          media={null}
          prepared={null}
          settings={settings}
          previewTheme={previewTheme}
          eyedropperActive={false}
          loadingFile={loadingFile}
          loadError={loadError}
          gifResult={null}
          pngResult={null}
          onChangeTheme={setPreviewTheme}
          onToggleEyedropper={setEyedropperActive}
          onPickBgColor={pickBgColorFromHex}
          onUpdateSettings={updateSettings}
          onFileSelected={handleLoadFile}
          onPickNewFile={openFilePicker}
          onLoadSample={handleLoadDemo}
        />
      ) : activeTab === 'editor' ? (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <MotionPresetDock
            media={media}
            prepared={prepared}
            settings={settings}
            previewTheme={previewTheme}
            onSelectAnimation={selectAnimation}
          />

          <CanvasViewport
            media={media}
            prepared={prepared}
            settings={settings}
            previewTheme={previewTheme}
            eyedropperActive={eyedropperActive}
            loadingFile={loadingFile}
            loadError={loadError}
            gifResult={gifResult}
            pngResult={pngResult}
            onChangeTheme={setPreviewTheme}
            onToggleEyedropper={setEyedropperActive}
            onPickBgColor={pickBgColorFromHex}
            onUpdateSettings={updateSettings}
            onFileSelected={handleLoadFile}
            onPickNewFile={openFilePicker}
            onLoadSample={handleLoadDemo}
          />

          <InspectorDock
            media={media}
            settings={settings}
            gifResult={gifResult}
            eyedropperActive={eyedropperActive}
            onToggleEyedropper={setEyedropperActive}
            onUpdateSettings={updateSettings}
            onTogglePsdLayer={togglePsdLayer}
            onHideLikelyPsdBackground={hideLikelyPsdBackground}
            onSelectPdfPage={selectPdfPage}
          />
        </div>
      ) : (
        <SpeedMatrixView
          media={media}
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
        />
      )}
    </div>
  );
}

export default App;
