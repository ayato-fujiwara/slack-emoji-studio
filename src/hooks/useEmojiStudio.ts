import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  createDefaultSettings,
  getAnimationMeta,
  normalizeSlackShortcode,
  suggestEmojiName,
} from '../lib/animations/registry';
import { encodeGifBatch, encodeGifPreview, yieldToUiFrame } from '../lib/export/gifBatch';
import { outputProblem } from '../lib/export/outputCheck';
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
  applySourceCropCanvas,
  isFullImageCrop,
  shouldAutoOpenInitialCrop,
} from '../lib/processing/crop';
import {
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
  const zipLockRef = useRef<AbortController | null>(null);

  // Resolve pending loads against the most recent committed edits, including
  // brush strokes made while a HEIC file or a PDF page is being decoded.
  const edit = useMemo(
    () => ({ media, settings, maskRevision }),
    [media, settings, maskRevision],
  );
  const currentEditRef = useRef(edit);
  const savedEditRef = useRef(edit);
  useLayoutEffect(() => {
    if (currentEditRef.current.media?.canvas !== media?.canvas) {
      savedEditRef.current = edit;
    }
    currentEditRef.current = edit;
  }, [edit, media]);

  const canReplaceEdits = useCallback(() => {
    return currentEditRef.current === savedEditRef.current ||
      window.confirm('未保存の編集内容が失われます。変更を破棄して切り替えますか？');
  }, []);

  // ZIP generation yields between items. Cancel the old pack if the user
  // switches files, starts editing or changes a setting during one of the yields.
  useLayoutEffect(() => {
    return () => zipLockRef.current?.abort();
  }, [edit, cropEditMode, maskEditMode, loadingFile, aiCutoutStatus.running]);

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
      loadRequestIdRef.current++;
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
      if (!canReplaceEdits()) {
        loaded.dispose?.();
        return;
      }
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
    [resetMaskState, canReplaceEdits],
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
      if (!media?.renderPage) return;
      const reqId = ++loadRequestIdRef.current;
      // Re-selecting the displayed page also supersedes a pending page render.
      if (media.currentPage === pageIndex) {
        setLoadingFile(false);
        return;
      }
      setLoadingFile(true);
      setLoadError(null);
      try {
        const canvas = await media.renderPage(pageIndex);
        if (reqId !== loadRequestIdRef.current || !canReplaceEdits()) return;
        resetMaskState();
        const nextMedia: LoadedMedia = {
          ...media,
          canvas,
          width: canvas.width,
          height: canvas.height,
          currentPage: pageIndex,
        };
        setMedia(nextMedia);
        setLastExport(null);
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
    [media, resetMaskState, isCustomEmojiName, canReplaceEdits],
  );

  const uncroppedBaseCanvas = useMemo(() => {
    if (!media) return null;
    return getUncroppedBaseCanvas(media, settings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, settings.selectedGifFrameIndex]);

  const rawBaseCanvas = useMemo(
    () => uncroppedBaseCanvas && applySourceCropCanvas(uncroppedBaseCanvas, settings.cropRect),
    [uncroppedBaseCanvas, settings.cropRect],
  );

  // A model result belongs to a particular source, crop, layer/frame and
  // editing mode. Never let a late response replace a newer manual edit.
  useLayoutEffect(() => {
    setAiCutoutStatus((status) =>
      status.running || status.error
        ? { running: false, label: '', pct: 0, error: null }
        : status,
    );
    return () => { aiRequestIdRef.current++; };
  }, [
    rawBaseCanvas,
    maskEditMode,
    cropEditMode,
    settings.cutoutModel,
    settings.bgRemoveMode,
    settings.bgColorHex,
  ]);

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

      if (changed && cutoutMask) {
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
      cutoutMask,
      syncActiveMaskToMaster,
    ],
  );

  const skipOrCancelCrop = useCallback(() => {
    // Draft rectangles live in CropEditorCanvas. Skipping is not an edit.
    setCropEditMode(false);
    setIsInitialCrop(false);
  }, []);

  const clearCrop = useCallback(() => {
    if (!settings.cropRect) return;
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
        error: !navigator.onLine
          ? 'オフラインのためAIモデルを読み込めません。接続を確認してもう一度お試しください。手動での切り抜きも可能です。'
          : err instanceof TypeError
            ? 'AIモデルを読み込めませんでした。通信環境を確認してもう一度お試しください。'
            : err instanceof Error
              ? `AI切り抜きに失敗しました。 ${err.message}`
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
  const latestStaticShortcodeRef = useRef(staticShortcode);
  useLayoutEffect(() => {
    latestSettingsRef.current = settings;
    latestStaticShortcodeRef.current = staticShortcode;
  }, [settings, staticShortcode]);

  // Debounced live encoding so UI sliders stay snappy while showing real <128KB size.
  // Excludes `emojiName` and `cutoutModel` so typing a shortcode never triggers GIF re-encoding.
  useLayoutEffect(() => {
    if (!prepared) {
      setGifResult(null);
      setPngResult(null);
      setEncodeError(null);
      setIsEncoding(false);
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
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
        if (signal.aborted) {
          URL.revokeObjectURL(png.url);
          return;
        }
        if (prevPngUrlRef.current) URL.revokeObjectURL(prevPngUrlRef.current);
        prevPngUrlRef.current = png.url;
        setPngResult(png);

        if (activeSettings.animation !== 'static') {
          const gif = await encodeGifPreview(prepared, activeSettings, signal);
          if (signal.aborted) {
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
        if (!signal.aborted) {
          console.error('Encoding failed:', err);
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
        if (!signal.aborted) setIsEncoding(false);
      }
    }, 120);

    return () => {
      controller.abort();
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

  const exportBlocked =
    !prepared || prepared.bbox.isEmpty || cropEditMode || isEncoding ||
    loadingFile || aiCutoutStatus.running || Boolean(encodeError);

  const downloadPrimary = useCallback(() => {
    if (exportBlocked || zipLockRef.current) return;
    const isStatic = settings.animation === 'static';
    const output = isStatic ? pngResult : gifResult;
    if (!output) return;
    const problem = outputProblem(output);
    if (problem) {
      setEncodeError(problem);
      return;
    }
    const activeShortcode = normalizeSlackShortcode(
      settings.emojiName || autoEmojiName,
    );
    const kind = isStatic ? 'png' : 'gif';
    const fileName = `${activeShortcode}.${kind}`;
    triggerDownload(output.url, fileName);
    savedEditRef.current = edit;
    notifyExportComplete({ kind, fileName, shortcode: activeShortcode });
  }, [
    edit,
    exportBlocked,
    settings.animation,
    settings.emojiName,
    autoEmojiName,
    pngResult,
    gifResult,
    notifyExportComplete,
  ]);

  const downloadStaticPng = useCallback(() => {
    if (exportBlocked || zipLockRef.current || !pngResult) return;
    const problem = outputProblem(pngResult);
    if (problem) {
      setEncodeError(problem);
      return;
    }
    const fileName = `${staticShortcode}.png`;
    triggerDownload(pngResult.url, fileName);
    notifyExportComplete({
      kind: 'png',
      fileName,
      shortcode: staticShortcode,
    });
  }, [
    exportBlocked,
    pngResult,
    staticShortcode,
    notifyExportComplete,
  ]);

  const downloadStarterZip = useCallback(async () => {
    if (exportBlocked || zipLockRef.current || !prepared) return;
    const controller = new AbortController();
    zipLockRef.current = controller;
    setIsExportingZip(true);
    setEncodeError(null);
    const totalItems = 7;
    setZipProgress({ current: 0, total: totalItems });

    try {
      const base = media?.baseName || 'custom_emoji';
      await yieldToUiFrame();
      if (controller.signal.aborted) return;
      const packStaticName = suggestEmojiName(
        base,
        { ...settings, animation: 'static' },
        media,
      );
      const png = await exportStaticPng(prepared, settings, packStaticName);
      URL.revokeObjectURL(png.url);
      if (controller.signal.aborted) return;
      const pngProblem = outputProblem(png);
      if (pngProblem) {
        setEncodeError(`ZIP作成を中止しました（${png.fileName}）。${pngProblem}`);
        return;
      }
      const still = { fileName: png.fileName, bytes: png.bytes };
      setZipProgress({ current: 1, total: totalItems });

      const packAnims: { id: AnimationId; dur: number }[] = [
        { id: 'spin', dur: settings.durationSec },
        { id: 'float', dur: 1.8 },
        { id: 'bounce', dur: 0.8 },
        { id: 'nod', dur: 0.7 },
        { id: 'shake', dur: 0.4 },
        { id: 'party', dur: 0.6 },
      ];

      const jobs = packAnims.map(({ id, dur }) => {
        const variant = { ...settings, animation: id, durationSec: dur };
        return { ...variant, emojiName: suggestEmojiName(base, variant, media) };
      });
      const gifs = await encodeGifBatch(prepared, jobs, controller.signal, count =>
        setZipProgress({ current: count + 1, total: totalItems }),
      );
      if (controller.signal.aborted) return;
      const zipFileName = `${base}_slack_emoji_pack.zip`;
      const zipBlob = createZipBlob([still, ...gifs]);
      triggerDownload(zipBlob, zipFileName);
      notifyExportComplete({
        kind: 'zip',
        fileName: zipFileName,
        shortcode: normalizeSlackShortcode(settings.emojiName || autoEmojiName),
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setEncodeError(
        err instanceof Error
          ? err.message
          : 'ZIPパックの書き出しに失敗しました。',
      );
    } finally {
      zipLockRef.current = null;
      setIsExportingZip(false);
      setZipProgress(null);
    }
  }, [
    prepared,
    exportBlocked,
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
