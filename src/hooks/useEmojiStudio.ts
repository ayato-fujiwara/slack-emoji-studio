import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createDefaultSettings,
  getAnimationMeta,
  normalizeSlackShortcode,
  suggestEmojiName,
} from '../lib/animations/registry';
import { exportAnimatedGif } from '../lib/export/gifEncoder';
import { exportStaticPng } from '../lib/export/pngExporter';
import { createZipBlob, triggerDownload } from '../lib/export/zipExporter';
import { loadMediaFile, loadSampleSharkAi } from '../lib/loaders';
import { runAiSubjectCutout } from '../lib/processing/aiCutout';
import {
  detectDominantCornerColor,
  rgbToHex,
} from '../lib/processing/backgroundRemove';
import {
  createCutoutMask,
  hasOpaqueBackgroundRgba,
  snapshotManualLayers,
} from '../lib/processing/cutoutMask';
import { isFullImageCrop } from '../lib/processing/crop';
import {
  getRawBaseCanvas,
  getUncroppedBaseCanvas,
  prepareMediaSource,
  type PreparedSource,
} from '../lib/processing/preprocess';
import type {
  AnimationId,
  CropRect,
  CutoutMaskData,
  EditorSettings,
  GifExportResult,
  LoadedMedia,
  PngExportResult,
  PreviewTheme,
  StudioTab,
} from '../types/emoji';

export interface AiCutoutStatus {
  running: boolean;
  label: string;
  pct: number;
  error: string | null;
}

interface ManualSnapshot {
  manualKeep: Uint8Array;
  manualErase: Uint8Array;
}

const MAX_UNDO_STEPS = 20;

export function useEmojiStudio() {
  const [media, setMedia] = useState<LoadedMedia | null>(null);
  const [settings, setSettings] = useState<EditorSettings>(() =>
    createDefaultSettings('custom_emoji'),
  );
  const [isCustomEmojiName, setIsCustomEmojiName] = useState(false);
  const [activeTab, setActiveTab] = useState<StudioTab>('editor');
  const [previewTheme, setPreviewTheme] = useState<PreviewTheme>('dark');
  const [eyedropperActive, setEyedropperActive] = useState(false);
  const [cropEditMode, setCropEditMode] = useState(false);
  const [isInitialCrop, setIsInitialCrop] = useState(false);
  const [maskEditMode, setMaskEditMode] = useState(false);
  const [hasOpaqueBg, setHasOpaqueBg] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [cutoutMask, setCutoutMask] = useState<CutoutMaskData | null>(null);
  const [maskRevision, setMaskRevision] = useState(0);
  const [aiCutoutStatus, setAiCutoutStatus] = useState<AiCutoutStatus>({
    running: false,
    label: '',
    pct: 0,
    error: null,
  });

  const undoStackRef = useRef<ManualSnapshot[]>([]);
  const redoStackRef = useRef<ManualSnapshot[]>([]);
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });

  const [gifResult, setGifResult] = useState<GifExportResult | null>(null);
  const [pngResult, setPngResult] = useState<PngExportResult | null>(null);
  const [isEncoding, setIsEncoding] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);

  const prevGifUrlRef = useRef<string | null>(null);
  const prevPngUrlRef = useRef<string | null>(null);

  const syncHistoryCounts = useCallback(() => {
    setHistoryCounts({
      undo: undoStackRef.current.length,
      redo: redoStackRef.current.length,
    });
  }, []);

  const resetMaskState = useCallback(() => {
    setCutoutMask(null);
    setMaskRevision((r) => r + 1);
    setMaskEditMode(false);
    setAiCutoutStatus({ running: false, label: '', pct: 0, error: null });
    undoStackRef.current = [];
    redoStackRef.current = [];
    setHistoryCounts({ undo: 0, redo: 0 });
  }, []);

  const applyNewMedia = useCallback(
    (loaded: LoadedMedia, options?: { openInitialCrop?: boolean }) => {
      const openInitialCrop = options?.openInitialCrop ?? false;
      const nextSettings = createDefaultSettings(loaded.baseName);
      let opaqueDetected = false;

      const ctx = loaded.canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        const data = ctx.getImageData(0, 0, loaded.width, loaded.height).data;
        opaqueDetected = hasOpaqueBackgroundRgba(data, loaded.width, loaded.height);
        const cornerColor = detectDominantCornerColor(
          data,
          loaded.width,
          loaded.height,
        );
        if (cornerColor) {
          nextSettings.bgColorHex = rgbToHex(
            cornerColor.r,
            cornerColor.g,
            cornerColor.b,
          );
        }
      }

      if (loaded.format === 'gif' && loaded.frames && loaded.frames.length > 1) {
        nextSettings.animation = 'original';
      }
      nextSettings.emojiName = suggestEmojiName(loaded.baseName, nextSettings, loaded);

      resetMaskState();
      setIsCustomEmojiName(false);
      setHasOpaqueBg(opaqueDetected);
      setMedia(loaded);
      setSettings(nextSettings);
      setLoadError(null);
      setEyedropperActive(false);
      setCropEditMode(openInitialCrop);
      setIsInitialCrop(openInitialCrop);
      setActiveTab('editor');
    },
    [resetMaskState],
  );

  const handleLoadFile = useCallback(
    async (file: File) => {
      setLoadingFile(true);
      setLoadError(null);
      try {
        const loaded = await loadMediaFile(file);
        applyNewMedia(loaded, { openInitialCrop: true });
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : 'ファイルの読み込みに失敗しました。',
        );
      } finally {
        setLoadingFile(false);
      }
    },
    [applyNewMedia],
  );

  const handleLoadDemo = useCallback(async () => {
    setLoadingFile(true);
    setLoadError(null);
    try {
      const demo = await loadSampleSharkAi();
      applyNewMedia(demo, { openInitialCrop: false });
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'サンプルの読み込みに失敗しました。',
      );
    } finally {
      setLoadingFile(false);
    }
  }, [applyNewMedia]);

  const pickBgColorFromHex = useCallback((hex: string) => {
    setSettings((prev) => ({
      ...prev,
      bgColorHex: hex,
      bgRemoveMode: prev.bgRemoveMode === 'none' ? 'flood-corners' : prev.bgRemoveMode,
    }));
    setEyedropperActive(false);
  }, []);

  const autoEmojiName = useMemo(
    () => suggestEmojiName(media?.baseName ?? 'custom_emoji', settings, media),
    [
      media,
      settings.animation,
      settings.durationSec,
      settings.direction,
      settings.intensity,
      settings.easing,
      settings.flipH,
      settings.flipV,
      settings.baseRotationDeg,
      settings.outlineMode,
      settings.outlineColor,
      settings.selectedGifFrameIndex,
    ],
  );

  const setCustomEmojiName = useCallback(
    (raw: string) => {
      const cleaned = raw.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
      const isCustom = cleaned !== autoEmojiName;
      setIsCustomEmojiName(isCustom);
      setSettings((prev) => ({
        ...prev,
        emojiName: cleaned,
      }));
    },
    [autoEmojiName],
  );

  const resetEmojiNameToAuto = useCallback(() => {
    setIsCustomEmojiName(false);
    setSettings((prev) => ({
      ...prev,
      emojiName: autoEmojiName,
    }));
  }, [autoEmojiName]);

  const updateSettings = useCallback(
    (patch: Partial<EditorSettings>) => {
      if (patch.emojiName !== undefined && Object.keys(patch).length === 1) {
        setCustomEmojiName(patch.emojiName);
        return;
      }
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (!isCustomEmojiName && patch.emojiName === undefined) {
          next.emojiName = suggestEmojiName(
            media?.baseName ?? 'custom_emoji',
            next,
            media,
          );
        }
        return next;
      });
    },
    [isCustomEmojiName, media, setCustomEmojiName],
  );

  const selectAnimation = useCallback(
    (animation: AnimationId) => {
      const meta = getAnimationMeta(animation);
      setSettings((prev) => {
        const next: EditorSettings = {
          ...prev,
          animation,
          durationSec:
            animation === 'spin' ? prev.durationSec : meta.defaultDurationSec,
        };
        if (!isCustomEmojiName) {
          next.emojiName = suggestEmojiName(
            media?.baseName ?? 'custom_emoji',
            next,
            media,
          );
        }
        return next;
      });
    },
    [isCustomEmojiName, media],
  );

  const togglePsdLayer = useCallback((layerId: string) => {
    setMedia((prev) => {
      if (!prev || !prev.psdLayers) return prev;
      return {
        ...prev,
        psdLayers: prev.psdLayers.map((l) =>
          l.id === layerId ? { ...l, visible: !l.visible } : l,
        ),
      };
    });
  }, []);

  const hideLikelyPsdBackground = useCallback(() => {
    setMedia((prev) => {
      if (!prev || !prev.psdLayers) return prev;
      return {
        ...prev,
        psdLayers: prev.psdLayers.map((l) =>
          l.isLikelyBackground ? { ...l, visible: false } : l,
        ),
      };
    });
  }, []);

  const selectPdfPage = useCallback(
    async (pageIndex: number) => {
      if (!media || !media.renderPage) return;
      setLoadingFile(true);
      try {
        const canvas = await media.renderPage(pageIndex);
        resetMaskState();
        const nextMedia: LoadedMedia = {
          ...media,
          canvas,
          width: canvas.width,
          height: canvas.height,
          currentPage: pageIndex,
        };
        setMedia(nextMedia);
        setSettings((prev) => {
          const next: EditorSettings = {
            ...prev,
            cropRect: null,
            cutoutEnabled: false,
          };
          if (!isCustomEmojiName) {
            next.emojiName = suggestEmojiName(nextMedia.baseName, next, nextMedia);
          }
          return next;
        });
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : 'アートボードの切り替えに失敗しました。',
        );
      } finally {
        setLoadingFile(false);
      }
    },
    [media, resetMaskState, isCustomEmojiName],
  );

  const uncroppedBaseCanvas = useMemo(() => {
    if (!media) return null;
    return getUncroppedBaseCanvas(media, settings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, settings.selectedGifFrameIndex]);

  const rawBaseCanvas = useMemo(() => {
    if (!media) return null;
    return getRawBaseCanvas(media, settings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, settings.selectedGifFrameIndex, settings.cropRect]);

  useEffect(() => {
    if (!rawBaseCanvas) {
      setHasOpaqueBg(false);
      return;
    }
    const ctx = rawBaseCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const data = ctx.getImageData(0, 0, rawBaseCanvas.width, rawBaseCanvas.height).data;
    setHasOpaqueBg(hasOpaqueBackgroundRgba(data, rawBaseCanvas.width, rawBaseCanvas.height));
  }, [rawBaseCanvas]);

  const openCropEditor = useCallback(() => {
    if (!media) return;
    setMaskEditMode(false);
    setEyedropperActive(false);
    setActiveTab('editor');
    setIsInitialCrop(false);
    setCropEditMode(true);
  }, [media]);

  const applyCrop = useCallback(
    (nextRect: CropRect | null) => {
      if (!uncroppedBaseCanvas) {
        setCropEditMode(false);
        setIsInitialCrop(false);
        return;
      }
      const normalized =
        !nextRect ||
        isFullImageCrop(nextRect, uncroppedBaseCanvas.width, uncroppedBaseCanvas.height)
          ? null
          : nextRect;

      const prev = settings.cropRect;
      const changed =
        (prev === null) !== (normalized === null) ||
        (prev !== null &&
          normalized !== null &&
          (prev.x !== normalized.x ||
            prev.y !== normalized.y ||
            prev.width !== normalized.width ||
            prev.height !== normalized.height));

      if (changed && cutoutMask) {
        resetMaskState();
      }

      let detectedBgHex: string | undefined;
      if (changed && normalized && settings.bgRemoveMode === 'none') {
        const ctx = uncroppedBaseCanvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          const sub = ctx.getImageData(
            normalized.x,
            normalized.y,
            normalized.width,
            normalized.height,
          ).data;
          const corner = detectDominantCornerColor(
            sub,
            normalized.width,
            normalized.height,
          );
          if (corner) {
            detectedBgHex = rgbToHex(corner.r, corner.g, corner.b);
          }
        }
      }

      setSettings((s) => ({
        ...s,
        cropRect: normalized,
        ...(detectedBgHex ? { bgColorHex: detectedBgHex } : {}),
        ...(changed && cutoutMask ? { cutoutEnabled: false } : {}),
      }));
      setCropEditMode(false);
      setIsInitialCrop(false);
    },
    [
      uncroppedBaseCanvas,
      settings.cropRect,
      settings.bgRemoveMode,
      cutoutMask,
      resetMaskState,
    ],
  );

  const skipOrCancelCrop = useCallback(() => {
    if (isInitialCrop) {
      setSettings((s) => ({ ...s, cropRect: null }));
    }
    setCropEditMode(false);
    setIsInitialCrop(false);
  }, [isInitialCrop]);

  const clearCrop = useCallback(() => {
    if (!settings.cropRect) return;
    if (cutoutMask) {
      resetMaskState();
    }
    setSettings((s) => ({
      ...s,
      cropRect: null,
      ...(cutoutMask ? { cutoutEnabled: false } : {}),
    }));
  }, [settings.cropRect, cutoutMask, resetMaskState]);

  const runAutoCutout = useCallback(async () => {
    if (!rawBaseCanvas || aiCutoutStatus.running) return;
    setAiCutoutStatus({
      running: true,
      label: 'AIモデルを準備中…',
      pct: 5,
      error: null,
    });
    setEyedropperActive(false);

    try {
      const aiAlpha = await runAiSubjectCutout(rawBaseCanvas, {
        model: settings.cutoutModel,
        onProgress: ({ label, pct }) => {
          setAiCutoutStatus({ running: true, label, pct, error: null });
        },
      });

      const nextMask = createCutoutMask(
        rawBaseCanvas.width,
        rawBaseCanvas.height,
        aiAlpha,
      );
      undoStackRef.current = [];
      redoStackRef.current = [];
      syncHistoryCounts();

      setCutoutMask(nextMask);
      setMaskRevision((r) => r + 1);
      setSettings((prev) => ({
        ...prev,
        cutoutEnabled: true,
        bgRemoveMode: 'none',
      }));
      setAiCutoutStatus({ running: false, label: '', pct: 100, error: null });
    } catch (err) {
      setAiCutoutStatus({
        running: false,
        label: '',
        pct: 0,
        error:
          err instanceof Error
            ? `AI切り抜きに失敗しました: ${err.message}`
            : 'AI切り抜きに失敗しました。通信環境をご確認のうえ再試行してください。',
      });
    }
  }, [rawBaseCanvas, aiCutoutStatus.running, settings.cutoutModel, syncHistoryCounts]);

  const openMaskBrushEditor = useCallback(() => {
    if (!rawBaseCanvas) return;
    if (!cutoutMask) {
      const manualMask = createCutoutMask(
        rawBaseCanvas.width,
        rawBaseCanvas.height,
        null,
      );
      undoStackRef.current = [];
      redoStackRef.current = [];
      syncHistoryCounts();
      setCutoutMask(manualMask);
      setMaskRevision((r) => r + 1);
    }
    setSettings((prev) => ({
      ...prev,
      cutoutEnabled: true,
    }));
    setEyedropperActive(false);
    setCropEditMode(false);
    setIsInitialCrop(false);
    setActiveTab('editor');
    setMaskEditMode(true);
  }, [rawBaseCanvas, cutoutMask, syncHistoryCounts]);

  const pushMaskUndoSnapshot = useCallback(() => {
    if (!cutoutMask) return;
    undoStackRef.current.push(snapshotManualLayers(cutoutMask));
    if (undoStackRef.current.length > MAX_UNDO_STEPS) {
      undoStackRef.current.shift();
    }
    redoStackRef.current = [];
    syncHistoryCounts();
  }, [cutoutMask, syncHistoryCounts]);

  const notifyMaskMutated = useCallback(() => {
    setMaskRevision((r) => r + 1);
  }, []);

  const undoMask = useCallback(() => {
    if (!cutoutMask || undoStackRef.current.length === 0) return;
    const prev = undoStackRef.current.pop()!;
    redoStackRef.current.push(snapshotManualLayers(cutoutMask));
    cutoutMask.manualKeep.set(prev.manualKeep);
    cutoutMask.manualErase.set(prev.manualErase);
    syncHistoryCounts();
    setMaskRevision((r) => r + 1);
  }, [cutoutMask, syncHistoryCounts]);

  const redoMask = useCallback(() => {
    if (!cutoutMask || redoStackRef.current.length === 0) return;
    const next = redoStackRef.current.pop()!;
    undoStackRef.current.push(snapshotManualLayers(cutoutMask));
    cutoutMask.manualKeep.set(next.manualKeep);
    cutoutMask.manualErase.set(next.manualErase);
    syncHistoryCounts();
    setMaskRevision((r) => r + 1);
  }, [cutoutMask, syncHistoryCounts]);

  const resetManualBrush = useCallback(() => {
    if (!cutoutMask) return;
    pushMaskUndoSnapshot();
    cutoutMask.manualKeep.fill(0);
    cutoutMask.manualErase.fill(0);
    setMaskRevision((r) => r + 1);
  }, [cutoutMask, pushMaskUndoSnapshot]);

  const clearCutoutMask = useCallback(() => {
    resetMaskState();
    setSettings((prev) => ({
      ...prev,
      cutoutEnabled: false,
      cutoutThreshold: 50,
      cutoutExpandPx: 0,
      cutoutFeatherPx: 1,
    }));
  }, [resetMaskState]);

  const prepared: PreparedSource | null = useMemo(() => {
    if (!media || (cropEditMode && isInitialCrop)) return null;
    // Depend on maskRevision so in-place manual brush strokes trigger recalculation
    void maskRevision;
    return prepareMediaSource(media, settings, cutoutMask);
  }, [media, cropEditMode, isInitialCrop, settings, cutoutMask, maskRevision]);

  const staticShortcode = useMemo(() => {
    if (settings.animation === 'static') {
      return normalizeSlackShortcode(settings.emojiName || autoEmojiName);
    }
    if (!isCustomEmojiName) {
      return suggestEmojiName(
        media?.baseName ?? 'custom_emoji',
        { ...settings, animation: 'static' },
        media,
      );
    }
    const cleanCustom = normalizeSlackShortcode(settings.emojiName || autoEmojiName);
    return cleanCustom.endsWith('_static') ? cleanCustom : `${cleanCustom}_static`;
  }, [settings, autoEmojiName, isCustomEmojiName, media]);

  // Debounced live encoding so UI sliders stay snappy while showing real <128KB size
  useEffect(() => {
    if (!prepared) {
      setGifResult(null);
      setPngResult(null);
      return;
    }

    let cancelled = false;
    setIsEncoding(true);

    const timer = window.setTimeout(async () => {
      try {
        const png = await exportStaticPng(prepared, settings, staticShortcode);
        if (cancelled) {
          URL.revokeObjectURL(png.url);
          return;
        }
        if (prevPngUrlRef.current) URL.revokeObjectURL(prevPngUrlRef.current);
        prevPngUrlRef.current = png.url;
        setPngResult(png);

        if (settings.animation !== 'static') {
          const gif = exportAnimatedGif(prepared, settings);
          if (cancelled) {
            URL.revokeObjectURL(gif.url);
            return;
          }
          if (prevGifUrlRef.current) URL.revokeObjectURL(prevGifUrlRef.current);
          prevGifUrlRef.current = gif.url;
          setGifResult(gif);
        } else {
          if (prevGifUrlRef.current) {
            URL.revokeObjectURL(prevGifUrlRef.current);
            prevGifUrlRef.current = null;
          }
          setGifResult(null);
        }
      } catch (err) {
        console.error('Encoding failed:', err);
      } finally {
        if (!cancelled) setIsEncoding(false);
      }
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [prepared, settings, staticShortcode]);

  useEffect(() => {
    return () => {
      if (prevGifUrlRef.current) URL.revokeObjectURL(prevGifUrlRef.current);
      if (prevPngUrlRef.current) URL.revokeObjectURL(prevPngUrlRef.current);
    };
  }, []);

  const downloadPrimary = useCallback(() => {
    const activeShortcode = normalizeSlackShortcode(
      settings.emojiName || autoEmojiName,
    );
    if (settings.animation === 'static') {
      if (pngResult) triggerDownload(pngResult.url, `${activeShortcode}.png`);
    } else if (gifResult) {
      triggerDownload(gifResult.url, `${activeShortcode}.gif`);
    }
  }, [settings.animation, settings.emojiName, autoEmojiName, pngResult, gifResult]);

  const downloadStaticPng = useCallback(() => {
    if (pngResult) triggerDownload(pngResult.url, `${staticShortcode}.png`);
  }, [pngResult, staticShortcode]);

  const downloadStarterZip = useCallback(async () => {
    if (!prepared) return;
    setIsExportingZip(true);
    try {
      const base = media?.baseName || 'custom_emoji';
      const packStaticName = suggestEmojiName(
        base,
        { ...settings, animation: 'static' },
        media,
      );
      const png = await exportStaticPng(prepared, settings, packStaticName);
      const packAnims: { id: AnimationId; dur: number }[] = [
        { id: 'spin', dur: settings.durationSec },
        { id: 'float', dur: 1.8 },
        { id: 'bounce', dur: 0.8 },
        { id: 'nod', dur: 0.7 },
        { id: 'shake', dur: 0.4 },
        { id: 'party', dur: 0.6 },
      ];

      const entries = [{ fileName: png.fileName, bytes: png.bytes }];
      URL.revokeObjectURL(png.url);

      for (const item of packAnims) {
        const itemSettings: EditorSettings = {
          ...settings,
          animation: item.id,
          durationSec: item.dur,
        };
        itemSettings.emojiName = suggestEmojiName(base, itemSettings, media);
        const res = exportAnimatedGif(prepared, itemSettings);
        URL.revokeObjectURL(res.url);
        entries.push({ fileName: res.fileName, bytes: res.bytes });
      }

      const zipBlob = createZipBlob(entries);
      triggerDownload(zipBlob, `${base}_slack_emoji_pack.zip`);
    } finally {
      setIsExportingZip(false);
    }
  }, [prepared, media, settings]);

  return {
    media,
    uncroppedBaseCanvas,
    rawBaseCanvas,
    prepared,
    settings,
    autoEmojiName,
    isCustomEmojiName,
    setCustomEmojiName,
    resetEmojiNameToAuto,
    activeTab,
    setActiveTab,
    previewTheme,
    setPreviewTheme,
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
    resetManualBrush,
    clearCutoutMask,
    canUndoMask: historyCounts.undo > 0,
    canRedoMask: historyCounts.redo > 0,
    loadingFile,
    loadError,
    setLoadError,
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
  };
}
