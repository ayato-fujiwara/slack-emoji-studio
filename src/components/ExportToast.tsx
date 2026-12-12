import { Check, CheckCircle2, Copy, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ExportCompleteInfo } from '../types/emoji';

interface ExportToastProps {
  exportInfo: ExportCompleteInfo;
  onClose: () => void;
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function ExportToast({ exportInfo, onClose }: ExportToastProps) {
  const [copied, setCopied] = useState(false);
  const [paused, setPaused] = useState(false);
  const timerRef = useRef<number | null>(null);
  const autoCloseRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
  }, [exportInfo.fileName, exportInfo.shortcode]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      if (autoCloseRef.current !== null) {
        window.clearTimeout(autoCloseRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (paused) return;
    autoCloseRef.current = window.setTimeout(
      () => onClose(),
      copied ? 1800 : 5500,
    );
    return () => {
      if (autoCloseRef.current !== null) {
        window.clearTimeout(autoCloseRef.current);
        autoCloseRef.current = null;
      }
    };
  }, [paused, copied, exportInfo.fileName, exportInfo.shortcode, onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopy = async () => {
    const ok = await copyTextWithFallback(exportInfo.shortcode);
    if (ok) {
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="fixed right-3 bottom-11 z-30 w-64 max-w-[calc(100vw-24px)] rounded-[2px] border border-[#2D313A] bg-[#141619] p-2.5 shadow-2xl sm:w-72 sm:p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
          <span className="shrink-0 text-[11px] font-semibold text-[#F3F4F6]">
            保存完了
          </span>
          <span className="truncate font-mono text-[10px] text-[#9CA3AF]">
            {exportInfo.fileName}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="閉じる"
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] text-[#9CA3AF] transition hover:bg-[#23272E] hover:text-white"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      <div className="mt-2 flex items-center gap-1.5">
        <code className="min-w-0 flex-1 truncate rounded-[2px] border border-[#26292E] bg-[#0D0E10] px-2 py-1 font-mono text-[11px] text-[#E5E7EB]">
          :{exportInfo.shortcode}:
        </code>
        <button
          type="button"
          onClick={handleCopy}
          className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-[2px] px-2.5 text-[10.5px] font-semibold text-white transition ${
            copied ? 'bg-[#059669]' : 'bg-[#2563EB] hover:bg-[#3B82F6]'
          }`}
        >
          {copied ? (
            <>
              <Check className="h-3 w-3" />
              コピー済
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              名前コピー
            </>
          )}
        </button>
      </div>

      <p className="mt-1.5 text-[10px] text-[#6B7280]">
        {exportInfo.kind === 'zip'
          ? 'ZIPを解凍し、Slackの「絵文字を追加」へ登録'
          : 'Slackの「絵文字を追加」に画像と名前を登録'}
      </p>
    </div>
  );
}
