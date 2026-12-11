import { useEffect, useRef, type ChangeEvent, type DragEvent } from 'react';
import { CompareGallery } from './components/CompareGallery';
import { ControlsPanel } from './components/ControlsPanel';
import { DropZone } from './components/DropZone';
import { ExportBar } from './components/ExportBar';
import { Header } from './components/Header';
import { PreviewStage } from './components/PreviewStage';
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
      className="min-h-screen bg-[#F6F7F9] text-slate-900"
      onDragOver={(e) => {
        if (media) e.preventDefault();
      }}
      onDrop={handleGlobalDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".ai,.psd,.png,.jpg,.jpeg,.gif,.svg,.webp,.pdf,image/*,application/pdf"
        onChange={handleFileInput}
        className="hidden"
        aria-label="画像ファイルアップロード"
      />

      <Header
        media={media}
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        onPickNewFile={openFilePicker}
        onLoadDemo={handleLoadDemo}
      />

      {!media || !prepared ? (
        <DropZone
          onFileSelected={handleLoadFile}
          onPickClick={openFilePicker}
          onLoadDemo={handleLoadDemo}
          loading={loadingFile}
          error={loadError}
        />
      ) : activeTab === 'editor' ? (
        <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
          {loadError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
              {loadError}
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5">
              <PreviewStage
                media={media}
                prepared={prepared}
                settings={settings}
                previewTheme={previewTheme}
                onChangeTheme={setPreviewTheme}
                gifResult={gifResult}
                pngResult={pngResult}
              />
            </div>

            <div className="lg:col-span-7">
              <ControlsPanel
                media={media}
                settings={settings}
                gifResult={gifResult}
                onUpdateSettings={updateSettings}
                onSelectAnimation={selectAnimation}
                onTogglePsdLayer={togglePsdLayer}
                onHideLikelyPsdBackground={hideLikelyPsdBackground}
                onSelectPdfPage={selectPdfPage}
              />
            </div>
          </div>

          <ExportBar
            settings={settings}
            onUpdateSettings={updateSettings}
            gifResult={gifResult}
            pngResult={pngResult}
            isEncoding={isEncoding}
            isExportingZip={isExportingZip}
            onDownloadPrimary={downloadPrimary}
            onDownloadPng={downloadStaticPng}
            onDownloadZipPack={downloadStarterZip}
          />
        </main>
      ) : (
        <CompareGallery
          mode={activeTab}
          media={media}
          prepared={prepared}
          settings={settings}
          previewTheme={previewTheme}
          onChangeTheme={setPreviewTheme}
          onPickSpeed={(dur) => {
            if (settings.animation === 'static' || settings.animation === 'original') {
              selectAnimation('spin');
            }
            updateSettings({ durationSec: dur });
            setActiveTab('editor');
          }}
          onPickAnimation={(anim) => {
            selectAnimation(anim);
            setActiveTab('editor');
          }}
        />
      )}
    </div>
  );
}

export default App;
