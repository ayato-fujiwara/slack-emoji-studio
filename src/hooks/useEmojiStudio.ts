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
import {
  loadMediaFile,
  loadSamplePreset,
  type SampleId,
} from '../lib/loaders';
import { runAiSubjectCutout } from '../lib/processing/aiCutout';
import {
  detectDominantCornerColor,
  rgbToHex,
} from '../lib/processing/backgroundRemove';
import {
  copyMaskInPlace,
  createCutoutMask,
  extractSubMaskFromMaster,
  hasOpaqueBackgroundRgba,
  invertCutoutMask,
  resolveEffectiveCropRect,
  restoreMaskSnapshot,
  snapshotManualLayers,
  writeSubMaskToMaster,
  type MaskSnapshot,
} from '../lib/processing/cutoutMask';
import {
  isFullImageCrop,
  shouldAutoOpenInitialCrop,
} from '../lib/processing/crop';
import {
  getRawBaseCanvas,
  getUncroppedBaseCanvas,
  prepareMediaSource,
  type PreparedSource,
  type PreprocessSettings,
} from '../lib/processing/preprocess';
import type {
  AnimationId,
  CropRect,
  CutoutMaskData,
  EditorSettings,
  ExportCompleteInfo,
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

const MAX_UNDO_STEPS = 20;

const ENCODING_SETTING_KEYS: ReadonlyArray<keyof EditorSettings> = [
  'alphaThreshold',
  'dither',
  'maxColors',
  'frameCountMode',
  'manualFrames',
  'autoOptimize128KB',
  'supersample',
];

function yieldToUiFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => window.setTimeout(resolve, 0));
    } else {
      window.setTimeout(resolve, 0);
    }
  });
}

export function useEmojiStudio() {
  const [media, setMedia] = useState<LoadedMedia | null>(null);
  const [settings, setSettings] = useState<EditorSettings>(() =>
    createDefaultSettings('custom_emoji'),
  );
  const [isCustomEmojiName, setIsCustomEmojiName] = useState(false);
  const [hasCustomDuration, setHasCustomDuration] = useState(false);
  const [activeTab, setActiveTab] = useState<StudioTab>('editor');
  const [previewTheme, setPreviewTheme] = useState<PreviewTheme>('dark');
  const [sourceView, setSourceView] = useState<'live' | 'encoded'>('live');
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

  const masterMaskRef = useRef<CutoutMaskData | null>(null);
  const undoStackRef = useRef<MaskSnapshot[]>([]);
  const redoStackRef = useRef<MaskSnapshot[]>([]);
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });

  const [gifResult, setGifResult] = useState<GifExportResult | null>(null);
  const [pngResult, setPngResult] = useState<PngExportResult | null>(null);
  const [isEncoding, setIsEncoding] = useState(false);
  const [encodeError, setEncodeError] = useState<string | null>(null);
  const [encodeRetryCount, setEncodeRetryCount] = useState(0);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [zipProgress, setZipProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [lastExport, setLastExport] = useState<ExportCompleteInfo | null>(null);

  const retryEncoding = useCallback(() => {
    setEncodeRetryCount((c) => c + 1);
  }, []);

  const dismissLastExport = useCallback(() => {
    setLastExport(null);
  }, []);

  const notifyExportComplete = useCallback((info: ExportCompleteInfo) => {
    setLastExport(info);
  }, []);

  const prevGifUrlRef = useRef<string | null>(null);
  const prevPngUrlRef = useRef<string | null>(null);
  const activeDisposeRef = useRef<LoadedMedia['dispose']>(undefined);
  const loadRequestIdRef = useRef(0);
  const aiRequestIdRef = useRef(0);
  const zipLockRef = useRef(false);

  // Dispose previous underlying format resources (e.g., PDF.js Worker) only when replaced or unmounted
  useEffect(() => {
    const nextDispose = media?.dispose;
    if (activeDisposeRef.current && activeDisposeRef.current !== nextDispose) {
      activeDisposeRef.current();
    }
    activeDisposeRef.current = nextDispose;
  }, [media]);

  useEffect(() => {
    return () => {
      activeDisposeRef.current?.();
      activeDisposeRef.current = undefined;
    };
  }, []);

  const syncHistoryCounts = useCallback(() => {
    setHistoryCounts({
      undo: undoStackRef.current.length,
      redo: redoStackRef.current.length,
    });
  }, []);

  const resetMaskState = useCallback(() => {
    aiRequestIdRef.current++;
    masterMaskRef.current = null;
    setCutoutMask(null);
    setMaskRevision((r) => r + 1);
    setMaskEditMode(false);
    setAiCutoutStatus({ running: false, label: '', pct: 0, error: null });
    undoStackRef.current = [];
    redoStackRef.current = [];
    setHistoryCounts({ undo: 0, redo: 0 });
  }, []);

  const applyNewMedia = useCallback(
    (loaded: LoadedMedia, options?: { openInitialCrop?: boolean | 'auto' }) => {
      const cropOption = options?.openInitialCrop ?? 'auto';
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

      const isAnimatedMultiFrame = Boolean(
        loaded.format === 'gif' && loaded.frames && loaded.frames.length > 1,
      );
      if (isAnimatedMultiFrame) {
        nextSettings.animation = 'original';
      }
      const openInitialCrop =
        cropOption === 'auto'
          ? shouldAutoOpenInitialCrop(
              loaded.width,
              loaded.height,
              opaqueDetected,
              isAnimatedMultiFrame,
            )
          : cropOption;

      nextSettings.emojiName = suggestEmojiName(loaded.baseName, nextSettings, loaded);

      if (prevGifUrlRef.current) {
        URL.revokeObjectURL(prevGifUrlRef.current);
        prevGifUrlRef.current = null;
      }
      if (prevPngUrlRef.current) {
        URL.revokeObjectURL(prevPngUrlRef.current);
        prevPngUrlRef.current = null;
      }
      setGifResult(null);
      setPngResult(null);
      setEncodeError(null);
      setIsEncoding(!openInitialCrop);

      resetMaskState();
      setLastExport(null);
      setIsCustomEmojiName(false);
      setHasCustomDuration(false);
      setSourceView('live');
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
      const reqId = ++loadRequestIdRef.current;
      setLoadingFile(true);
      setLoadError(null);
      try {
        const loaded = await loadMediaFile(file);
        if (reqId !== loadRequestIdRef.current) {
          loaded.dispose?.();
          return;
        }
        applyNewMedia(loaded);
      } catch (err) {
        if (reqId === loadRequestIdRef.current) {
          setLoadError(
            err instanceof Error ? err.message : 'ファイルの読み込みに失敗しました。',
          );
        }
      } finally {
        if (reqId === loadRequestIdRef.current) {
          setLoadingFile(false);
        }
      }
    },
    [applyNewMedia],
  );

  const handleLoadDemo = useCallback(
    async (sampleId: SampleId = 'shark-vector') => {
      const reqId = ++loadRequestIdRef.current;
      setLoadingFile(true);
      setLoadError(null);
      try {
        const demo = await loadSamplePreset(sampleId);
        if (reqId !== loadRequestIdRef.current) {
          demo.dispose?.();
          return;
        }
        applyNewMedia(demo);
      } catch (err) {
        if (reqId === loadRequestIdRef.current) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'サンプルの読み込みに失敗しました。',
          );
        }
      } finally {
        if (reqId === loadRequestIdRef.current) {
          setLoadingFile(false);
        }
      }
    },
    [applyNewMedia],
  );

  const dismissLoadError = useCallback(() => {
    setLoadError(null);
  }, []);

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
      if (patch.durationSec !== undefined) {
        setHasCustomDuration(true);
      }
      if (ENCODING_SETTING_KEYS.some((key) => patch[key] !== undefined)) {
        setSourceView('encoded');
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
        const keepDuration =
          hasCustomDuration || animation === 'static' || animation === 'original';
        const next: EditorSettings = {
          ...prev,
          animation,
          durationSec: keepDuration ? prev.durationSec : meta.defaultDurationSec,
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
    [hasCustomDuration, isCustomEmojiName, media],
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
      const reqId = ++loadRequestIdRef.current;
      setLoadingFile(true);
      setLoadError(null);
      try {
        const canvas = await media.renderPage(pageIndex);
        if (reqId !== loadRequestIdRef.current) return;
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
        if (reqId === loadRequestIdRef.current) {
          setLoadError(
            err instanceof Error ? err.message : 'アートボードの切り替えに失敗しました。',
          );
        }
      } finally {
        if (reqId === loadRequestIdRef.current) {
          setLoadingFile(false);
        }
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

  const ensureMasterMask = useCallback((): CutoutMaskData | null => {
    if (!uncroppedBaseCanvas) return null;
    const w = uncroppedBaseCanvas.width;
    const h = uncroppedBaseCanvas.height;
    if (
      !masterMaskRef.current ||
      masterMaskRef.current.width !== w ||
      masterMaskRef.current.height !== h
    ) {
      masterMaskRef.current = createCutoutMask(w, h, null);
    }
    return masterMaskRef.current;
  }, [uncroppedBaseCanvas]);

  const syncActiveMaskToMaster = useCallback(
    (
      activeMask: CutoutMaskData | null = cutoutMask,
      cropRect: CropRect | null = settings.cropRect,
    ): CutoutMaskData | null => {
      const master = ensureMasterMask();
      if (!master || !activeMask) return master;
      const rect = resolveEffectiveCropRect(cropRect, master.width, master.height);
      writeSubMaskToMaster(master, activeMask, rect);
      return master;
    },
    [cutoutMask, settings.cropRect, ensureMasterMask],
  );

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

      if (changed) {
        if (aiCutoutStatus.running) {
          aiRequestIdRef.current++;
          setAiCutoutStatus({ running: false, label: '', pct: 0, error: null });
        }
        if (cutoutMask) {
          const master = syncActiveMaskToMaster(cutoutMask, prev);
          if (master) {
            const nextCrop = resolveEffectiveCropRect(
              normalized,
              master.width,
              master.height,
            );
            setCutoutMask(extractSubMaskFromMaster(master, nextCrop));
            setMaskRevision((r) => r + 1);
          }
        }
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
      }));
      setCropEditMode(false);
      setIsInitialCrop(false);
    },
    [
      uncroppedBaseCanvas,
      settings.cropRect,
      settings.bgRemoveMode,
      aiCutoutStatus.running,
      cutoutMask,
      syncActiveMaskToMaster,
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
    if (aiCutoutStatus.running) {
      aiRequestIdRef.current++;
      setAiCutoutStatus({ running: false, label: '', pct: 0, error: null });
    }
    if (cutoutMask && uncroppedBaseCanvas) {
      const master = syncActiveMaskToMaster(cutoutMask, settings.cropRect);
      if (master) {
        const fullRect = resolveEffectiveCropRect(
          null,
          master.width,
          master.height,
        );
        setCutoutMask(extractSubMaskFromMaster(master, fullRect));
        setMaskRevision((r) => r + 1);
      }
    }
    setSettings((s) => ({
      ...s,
      cropRect: null,
    }));
  }, [
    settings.cropRect,
    aiCutoutStatus.running,
    cutoutMask,
    uncroppedBaseCanvas,
    syncActiveMaskToMaster,
  ]);

  const runAutoCutout = useCallback(async () => {
    if (!rawBaseCanvas || aiCutoutStatus.running) return;
    const targetCanvas = rawBaseCanvas;
    const targetCropRect = settings.cropRect;
    const aiReqId = ++aiRequestIdRef.current;
    setAiCutoutStatus({
      running: true,
      label: 'AIモデルを準備中…',
      pct: 5,
      error: null,
    });
    setEyedropperActive(false);

    try {
      const aiAlpha = await runAiSubjectCutout(targetCanvas, {
        model: settings.cutoutModel,
        onProgress: ({ label, pct }) => {
          if (aiReqId !== aiRequestIdRef.current) return;
          setAiCutoutStatus({ running: true, label, pct, error: null });
        },
      });
      if (aiReqId !== aiRequestIdRef.current) return;

      let nextMask: CutoutMaskData;
      if (
        cutoutMask &&
        cutoutMask.width === targetCanvas.width &&
        cutoutMask.height === targetCanvas.height
      ) {
        const master = syncActiveMaskToMaster(cutoutMask, targetCropRect);
        if (master) {
          undoStackRef.current.push(snapshotManualLayers(master, true));
          if (undoStackRef.current.length > MAX_UNDO_STEPS) {
            undoStackRef.current.shift();
          }
          redoStackRef.current = [];
          syncHistoryCounts();
        }
        nextMask = {
          width: targetCanvas.width,
          height: targetCanvas.height,
          aiAlpha: new Uint8Array(aiAlpha),
          manualKeep: new Uint8Array(cutoutMask.manualKeep),
          manualErase: new Uint8Array(cutoutMask.manualErase),
        };
      } else {
        nextMask = createCutoutMask(
          targetCanvas.width,
          targetCanvas.height,
          aiAlpha,
        );
        undoStackRef.current = [];
        redoStackRef.current = [];
        syncHistoryCounts();
      }

      syncActiveMaskToMaster(nextMask, targetCropRect);
      setCutoutMask(nextMask);
      setMaskRevision((r) => r + 1);
      setSettings((prev) => ({
        ...prev,
        cutoutEnabled: true,
        bgRemoveMode: 'none',
      }));
      setAiCutoutStatus({ running: false, label: '', pct: 100, error: null });
    } catch (err) {
      if (aiReqId !== aiRequestIdRef.current) return;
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
  }, [
    rawBaseCanvas,
    settings.cropRect,
    aiCutoutStatus.running,
    settings.cutoutModel,
    cutoutMask,
    syncActiveMaskToMaster,
    syncHistoryCounts,
  ]);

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
      syncActiveMaskToMaster(manualMask, settings.cropRect);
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
  }, [
    rawBaseCanvas,
    cutoutMask,
    settings.cropRect,
    syncActiveMaskToMaster,
    syncHistoryCounts,
  ]);

  const pushMaskUndoSnapshot = useCallback(
    (cloneAiAlpha = false) => {
      if (!cutoutMask) return;
      const master = syncActiveMaskToMaster(cutoutMask, settings.cropRect);
      if (!master) return;
      undoStackRef.current.push(snapshotManualLayers(master, cloneAiAlpha));
      if (undoStackRef.current.length > MAX_UNDO_STEPS) {
        undoStackRef.current.shift();
      }
      redoStackRef.current = [];
      syncHistoryCounts();
    },
    [cutoutMask, settings.cropRect, syncActiveMaskToMaster, syncHistoryCounts],
  );

  const notifyMaskMutated = useCallback(() => {
    if (cutoutMask) {
      syncActiveMaskToMaster(cutoutMask, settings.cropRect);
    }
    setMaskRevision((r) => r + 1);
  }, [cutoutMask, settings.cropRect, syncActiveMaskToMaster]);

  const undoMask = useCallback(() => {
    if (!cutoutMask || undoStackRef.current.length === 0) return;
    const master = syncActiveMaskToMaster(cutoutMask, settings.cropRect);
    if (!master) return;
    const prev = undoStackRef.current.pop()!;
    const cloneAi = prev.aiAlpha !== master.aiAlpha;
    redoStackRef.current.push(snapshotManualLayers(master, cloneAi));
    restoreMaskSnapshot(master, prev);
    const activeRect = resolveEffectiveCropRect(
      settings.cropRect,
      master.width,
      master.height,
    );
    const nextSub = extractSubMaskFromMaster(master, activeRect);
    if (
      cutoutMask.width === nextSub.width &&
      cutoutMask.height === nextSub.height
    ) {
      copyMaskInPlace(cutoutMask, nextSub);
    } else {
      setCutoutMask(nextSub);
    }
    syncHistoryCounts();
    setMaskRevision((r) => r + 1);
  }, [cutoutMask, settings.cropRect, syncActiveMaskToMaster, syncHistoryCounts]);

  const redoMask = useCallback(() => {
    if (!cutoutMask || redoStackRef.current.length === 0) return;
    const master = syncActiveMaskToMaster(cutoutMask, settings.cropRect);
    if (!master) return;
    const next = redoStackRef.current.pop()!;
    const cloneAi = next.aiAlpha !== master.aiAlpha;
    undoStackRef.current.push(snapshotManualLayers(master, cloneAi));
    restoreMaskSnapshot(master, next);
    const activeRect = resolveEffectiveCropRect(
      settings.cropRect,
      master.width,
      master.height,
    );
    const nextSub = extractSubMaskFromMaster(master, activeRect);
    if (
      cutoutMask.width === nextSub.width &&
      cutoutMask.height === nextSub.height
    ) {
      copyMaskInPlace(cutoutMask, nextSub);
    } else {
      setCutoutMask(nextSub);
    }
    syncHistoryCounts();
    setMaskRevision((r) => r + 1);
  }, [cutoutMask, settings.cropRect, syncActiveMaskToMaster, syncHistoryCounts]);

  const invertMask = useCallback(() => {
    if (!cutoutMask) return;
    pushMaskUndoSnapshot(true);
    invertCutoutMask(cutoutMask, settings.cutoutThreshold);
    syncActiveMaskToMaster(cutoutMask, settings.cropRect);
    setMaskRevision((r) => r + 1);
  }, [
    cutoutMask,
    pushMaskUndoSnapshot,
    settings.cutoutThreshold,
    settings.cropRect,
    syncActiveMaskToMaster,
  ]);

  const resetManualBrush = useCallback(() => {
    if (!cutoutMask) return;
    pushMaskUndoSnapshot();
    cutoutMask.manualKeep.fill(0);
    cutoutMask.manualErase.fill(0);
    syncActiveMaskToMaster(cutoutMask, settings.cropRect);
    setMaskRevision((r) => r + 1);
  }, [cutoutMask, pushMaskUndoSnapshot, settings.cropRect, syncActiveMaskToMaster]);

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

  const needsOriginalFrames =
    settings.animation === 'original' &&
    Boolean(media?.frames && media.frames.length > 1);

  const preprocessConfig: PreprocessSettings = useMemo(
    () => ({
      animation: needsOriginalFrames ? 'original' : 'spin',
      cropRect: settings.cropRect,
      selectedGifFrameIndex: settings.selectedGifFrameIndex,
      cutoutEnabled: settings.cutoutEnabled,
      cutoutThreshold: settings.cutoutThreshold,
      cutoutExpandPx: settings.cutoutExpandPx,
      cutoutFeatherPx: settings.cutoutFeatherPx,
      bgRemoveMode: settings.bgRemoveMode,
      bgColorHex: settings.bgColorHex,
      bgTolerance: settings.bgTolerance,
      bgEdgeCleanup: settings.bgEdgeCleanup,
      brightness: settings.brightness,
      contrast: settings.contrast,
      saturation: settings.saturation,
      hueShift: settings.hueShift,
      autoTrim: settings.autoTrim,
      outlineMode: settings.outlineMode,
      outlineColor: settings.outlineColor,
      outlineWidth: settings.outlineWidth,
    }),
    [
      needsOriginalFrames,
      settings.cropRect,
      settings.selectedGifFrameIndex,
      settings.cutoutEnabled,
      settings.cutoutThreshold,
      settings.cutoutExpandPx,
      settings.cutoutFeatherPx,
      settings.bgRemoveMode,
      settings.bgColorHex,
      settings.bgTolerance,
      settings.bgEdgeCleanup,
      settings.brightness,
      settings.contrast,
      settings.saturation,
      settings.hueShift,
      settings.autoTrim,
      settings.outlineMode,
      settings.outlineColor,
      settings.outlineWidth,
    ],
  );

  const prepared: PreparedSource | null = useMemo(() => {
    if (!media || (cropEditMode && isInitialCrop)) return null;
    // Depend on maskRevision so in-place manual brush strokes trigger recalculation
    void maskRevision;
    return prepareMediaSource(media, preprocessConfig, cutoutMask);
  }, [media, cropEditMode, isInitialCrop, preprocessConfig, cutoutMask, maskRevision]);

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

  const latestSettingsRef = useRef(settings);
  latestSettingsRef.current = settings;
  const latestStaticShortcodeRef = useRef(staticShortcode);
  latestStaticShortcodeRef.current = staticShortcode;

  // Debounced live encoding so UI sliders stay snappy while showing real <128KB size.
  // Excludes `emojiName` and `cutoutModel` so typing a shortcode never triggers GIF re-encoding.
  useEffect(() => {
    if (!prepared) {
      setGifResult(null);
      setPngResult(null);
      setEncodeError(null);
      setIsEncoding(false);
      return;
    }

    let cancelled = false;
    setIsEncoding(true);
    setEncodeError(null);

    const timer = window.setTimeout(async () => {
      try {
        const activeSettings = latestSettingsRef.current;
        const activeStaticCode = latestStaticShortcodeRef.current;

        const png = await exportStaticPng(
          prepared,
          activeSettings,
          activeStaticCode,
        );
        if (cancelled) {
          URL.revokeObjectURL(png.url);
          return;
        }
        if (prevPngUrlRef.current) URL.revokeObjectURL(prevPngUrlRef.current);
        prevPngUrlRef.current = png.url;
        setPngResult(png);

        if (activeSettings.animation !== 'static') {
          const gif = exportAnimatedGif(prepared, activeSettings);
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
        if (!cancelled) {
          if (prevGifUrlRef.current) {
            URL.revokeObjectURL(prevGifUrlRef.current);
            prevGifUrlRef.current = null;
          }
          if (prevPngUrlRef.current) {
            URL.revokeObjectURL(prevPngUrlRef.current);
            prevPngUrlRef.current = null;
          }
          setGifResult(null);
          setPngResult(null);
          setEncodeError(
            err instanceof Error
              ? err.message
              : '出力データの生成に失敗しました。',
          );
        }
      } finally {
        if (!cancelled) setIsEncoding(false);
      }
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    prepared,
    encodeRetryCount,
    settings.animation,
    settings.durationSec,
    settings.direction,
    settings.intensity,
    settings.easing,
    settings.fitMode,
    settings.paddingPx,
    settings.scale,
    settings.offsetX,
    settings.offsetY,
    settings.baseRotationDeg,
    settings.flipH,
    settings.flipV,
    settings.alphaThreshold,
    settings.autoOptimize128KB,
    settings.frameCountMode,
    settings.manualFrames,
    settings.maxColors,
    settings.supersample,
    settings.dither,
  ]);

  useEffect(() => {
    return () => {
      if (prevGifUrlRef.current) URL.revokeObjectURL(prevGifUrlRef.current);
      if (prevPngUrlRef.current) URL.revokeObjectURL(prevPngUrlRef.current);
    };
  }, []);

  const downloadPrimary = useCallback(() => {
    if (cropEditMode || isEncoding || loadingFile || prepared?.bbox.isEmpty) {
      return;
    }
    const activeShortcode = normalizeSlackShortcode(
      settings.emojiName || autoEmojiName,
    );
    if (settings.animation === 'static') {
      if (pngResult && pngResult.hasVisibleContent) {
        const fileName = `${activeShortcode}.png`;
        triggerDownload(pngResult.url, fileName);
        notifyExportComplete({
          kind: 'png',
          fileName,
          shortcode: activeShortcode,
        });
      }
    } else if (gifResult && gifResult.hasVisibleContent) {
      const fileName = `${activeShortcode}.gif`;
      triggerDownload(gifResult.url, fileName);
      notifyExportComplete({
        kind: 'gif',
        fileName,
        shortcode: activeShortcode,
      });
    }
  }, [
    cropEditMode,
    isEncoding,
    loadingFile,
    prepared,
    settings.animation,
    settings.emojiName,
    autoEmojiName,
    pngResult,
    gifResult,
    notifyExportComplete,
  ]);

  const downloadStaticPng = useCallback(() => {
    if (cropEditMode || isEncoding || loadingFile || prepared?.bbox.isEmpty) {
      return;
    }
    if (pngResult && pngResult.hasVisibleContent) {
      const fileName = `${staticShortcode}.png`;
      triggerDownload(pngResult.url, fileName);
      notifyExportComplete({
        kind: 'png',
        fileName,
        shortcode: staticShortcode,
      });
    }
  }, [
    cropEditMode,
    isEncoding,
    loadingFile,
    prepared,
    pngResult,
    staticShortcode,
    notifyExportComplete,
  ]);

  const downloadStarterZip = useCallback(async () => {
    if (
      !prepared ||
      prepared.bbox.isEmpty ||
      zipLockRef.current ||
      cropEditMode ||
      isEncoding ||
      loadingFile
    ) {
      return;
    }
    zipLockRef.current = true;
    setIsExportingZip(true);
    setEncodeError(null);
    const totalItems = 7;
    setZipProgress({ current: 0, total: totalItems });

    try {
      const base = media?.baseName || 'custom_emoji';
      await yieldToUiFrame();
      const packStaticName = suggestEmojiName(
        base,
        { ...settings, animation: 'static' },
        media,
      );
      const png = await exportStaticPng(prepared, settings, packStaticName);
      URL.revokeObjectURL(png.url);
      if (!png.hasVisibleContent) {
        setEncodeError('可視ピクセルが空のためZIPを書き出せませんでした。');
        return;
      }
      const entries = [{ fileName: png.fileName, bytes: png.bytes }];
      setZipProgress({ current: 1, total: totalItems });

      const packAnims: { id: AnimationId; dur: number }[] = [
        { id: 'spin', dur: settings.durationSec },
        { id: 'float', dur: 1.8 },
        { id: 'bounce', dur: 0.8 },
        { id: 'nod', dur: 0.7 },
        { id: 'shake', dur: 0.4 },
        { id: 'party', dur: 0.6 },
      ];

      for (let i = 0; i < packAnims.length; i++) {
        await yieldToUiFrame();
        const item = packAnims[i];
        const itemSettings: EditorSettings = {
          ...settings,
          animation: item.id,
          durationSec: item.dur,
        };
        itemSettings.emojiName = suggestEmojiName(base, itemSettings, media);
        const res = exportAnimatedGif(prepared, itemSettings);
        URL.revokeObjectURL(res.url);
        if (!res.hasVisibleContent) {
          setEncodeError('可視ピクセルが空のためZIPを書き出せませんでした。');
          return;
        }
        entries.push({ fileName: res.fileName, bytes: res.bytes });
        setZipProgress({ current: i + 2, total: totalItems });
      }

      const zipFileName = `${base}_slack_emoji_pack.zip`;
      const zipBlob = createZipBlob(entries);
      triggerDownload(zipBlob, zipFileName);
      notifyExportComplete({
        kind: 'zip',
        fileName: zipFileName,
        shortcode: normalizeSlackShortcode(settings.emojiName || autoEmojiName),
      });
    } catch (err) {
      setEncodeError(
        err instanceof Error
          ? err.message
          : 'ZIPパックの書き出しに失敗しました。',
      );
    } finally {
      zipLockRef.current = false;
      setIsExportingZip(false);
      setZipProgress(null);
    }
  }, [
    prepared,
    cropEditMode,
    isEncoding,
    loadingFile,
    media,
    settings,
    autoEmojiName,
    notifyExportComplete,
  ]);

  return {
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
    canUndoMask: historyCounts.undo > 0,
    canRedoMask: historyCounts.redo > 0,
    loadingFile,
    loadError,
    setLoadError,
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
  };
}
