import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createDefaultSettings,
  getAnimationMeta,
  suggestEmojiName,
} from '../lib/animations/registry';
import { exportAnimatedGif } from '../lib/export/gifEncoder';
import { exportStaticPng } from '../lib/export/pngExporter';
import { createZipBlob, triggerDownload } from '../lib/export/zipExporter';
import { loadMediaFile, loadSampleSharkAi } from '../lib/loaders';
import {
  detectDominantCornerColor,
  rgbToHex,
} from '../lib/processing/backgroundRemove';
import { prepareMediaSource, type PreparedSource } from '../lib/processing/preprocess';
import type {
  AnimationId,
  EditorSettings,
  GifExportResult,
  LoadedMedia,
  PngExportResult,
  PreviewTheme,
  StudioTab,
} from '../types/emoji';

export function useEmojiStudio() {
  const [media, setMedia] = useState<LoadedMedia | null>(null);
  const [settings, setSettings] = useState<EditorSettings>(() =>
    createDefaultSettings('custom_emoji'),
  );
  const [activeTab, setActiveTab] = useState<StudioTab>('editor');
  const [previewTheme, setPreviewTheme] = useState<PreviewTheme>('dark');
  const [eyedropperActive, setEyedropperActive] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [gifResult, setGifResult] = useState<GifExportResult | null>(null);
  const [pngResult, setPngResult] = useState<PngExportResult | null>(null);
  const [isEncoding, setIsEncoding] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);

  const prevGifUrlRef = useRef<string | null>(null);
  const prevPngUrlRef = useRef<string | null>(null);

  const applyNewMedia = useCallback((loaded: LoadedMedia) => {
    const nextSettings = createDefaultSettings(loaded.baseName);

    // Suggest background removal if JPG or opaque corner background detected
    const ctx = loaded.canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      const data = ctx.getImageData(0, 0, loaded.width, loaded.height).data;
      const cornerColor = detectDominantCornerColor(data, loaded.width, loaded.height);
      if (cornerColor) {
        nextSettings.bgColorHex = rgbToHex(cornerColor.r, cornerColor.g, cornerColor.b);
        if (loaded.format === 'jpg') {
          nextSettings.bgRemoveMode = 'flood-corners';
        }
      }
    }

    if (loaded.format === 'gif' && loaded.frames && loaded.frames.length > 1) {
      nextSettings.animation = 'original';
      nextSettings.emojiName = suggestEmojiName(loaded.baseName, 'original', 'ccw');
    }

    setMedia(loaded);
    setSettings(nextSettings);
    setLoadError(null);
    setActiveTab('editor');
  }, []);

  const handleLoadFile = useCallback(
    async (file: File) => {
      setLoadingFile(true);
      setLoadError(null);
      try {
        const loaded = await loadMediaFile(file);
        applyNewMedia(loaded);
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
      applyNewMedia(demo);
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

  const updateSettings = useCallback(
    (patch: Partial<EditorSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        // Keep emojiName synced if user hasn't manually diverged from auto suggestion
        const prevAuto = suggestEmojiName(
          media?.baseName ?? 'custom_emoji',
          prev.animation,
          prev.direction,
        );
        if (
          (patch.animation !== undefined || patch.direction !== undefined) &&
          prev.emojiName === prevAuto &&
          patch.emojiName === undefined
        ) {
          next.emojiName = suggestEmojiName(
            media?.baseName ?? 'custom_emoji',
            next.animation,
            next.direction,
          );
        }
        return next;
      });
    },
    [media?.baseName],
  );

  const selectAnimation = useCallback(
    (animation: AnimationId) => {
      const meta = getAnimationMeta(animation);
      setSettings((prev) => {
        const prevAuto = suggestEmojiName(
          media?.baseName ?? 'custom_emoji',
          prev.animation,
          prev.direction,
        );
        const keepAutoName = prev.emojiName === prevAuto;
        return {
          ...prev,
          animation,
          durationSec:
            animation === 'spin' ? prev.durationSec : meta.defaultDurationSec,
          emojiName: keepAutoName
            ? suggestEmojiName(media?.baseName ?? 'custom_emoji', animation, prev.direction)
            : prev.emojiName,
        };
      });
    },
    [media?.baseName],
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
        setMedia((prev) =>
          prev
            ? {
                ...prev,
                canvas,
                width: canvas.width,
                height: canvas.height,
                currentPage: pageIndex,
              }
            : null,
        );
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : 'アートボードの切り替えに失敗しました。',
        );
      } finally {
        setLoadingFile(false);
      }
    },
    [media],
  );

  const prepared: PreparedSource | null = useMemo(() => {
    if (!media) return null;
    return prepareMediaSource(media, settings);
  }, [media, settings]);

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
        const png = await exportStaticPng(prepared, settings);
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
  }, [prepared, settings]);

  useEffect(() => {
    return () => {
      if (prevGifUrlRef.current) URL.revokeObjectURL(prevGifUrlRef.current);
      if (prevPngUrlRef.current) URL.revokeObjectURL(prevPngUrlRef.current);
    };
  }, []);

  const downloadPrimary = useCallback(() => {
    if (settings.animation === 'static') {
      if (pngResult) triggerDownload(pngResult.url, pngResult.fileName);
    } else if (gifResult) {
      triggerDownload(gifResult.url, gifResult.fileName);
    }
  }, [settings.animation, pngResult, gifResult]);

  const downloadStaticPng = useCallback(() => {
    if (pngResult) triggerDownload(pngResult.url, pngResult.fileName);
  }, [pngResult]);

  const downloadStarterZip = useCallback(async () => {
    if (!prepared) return;
    setIsExportingZip(true);
    try {
      const base = media?.baseName || 'custom_emoji';
      const png = await exportStaticPng(prepared, settings);
      const packAnims: { id: AnimationId; dur: number; suffix: string }[] = [
        { id: 'spin', dur: settings.durationSec, suffix: `spin_${settings.direction}` },
        { id: 'float', dur: 1.8, suffix: 'float' },
        { id: 'bounce', dur: 0.8, suffix: 'bounce' },
        { id: 'nod', dur: 0.7, suffix: 'nod' },
        { id: 'shake', dur: 0.4, suffix: 'shake' },
        { id: 'party', dur: 0.6, suffix: 'party' },
      ];

      const entries = [{ fileName: png.fileName, bytes: png.bytes }];
      for (const item of packAnims) {
        const res = exportAnimatedGif(prepared, {
          ...settings,
          animation: item.id,
          durationSec: item.dur,
          emojiName: `${base}_${item.suffix}`,
        });
        URL.revokeObjectURL(res.url);
        entries.push({ fileName: res.fileName, bytes: res.bytes });
      }

      const zipBlob = createZipBlob(entries);
      triggerDownload(zipBlob, `${base}_slack_emoji_pack.zip`);
    } finally {
      setIsExportingZip(false);
    }
  }, [prepared, media?.baseName, settings]);

  return {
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
