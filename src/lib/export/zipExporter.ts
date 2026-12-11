import { zipSync } from 'fflate';

export interface ZipEntryInput {
  fileName: string;
  bytes: Uint8Array;
}

export function createZipBlob(entries: ZipEntryInput[]): Blob {
  const files: Record<string, Uint8Array> = {};
  const usedNames = new Set<string>();

  for (const entry of entries) {
    let name = entry.fileName;
    if (usedNames.has(name)) {
      const dot = name.lastIndexOf('.');
      const stem = dot >= 0 ? name.slice(0, dot) : name;
      const ext = dot >= 0 ? name.slice(dot) : '';
      let counter = 2;
      while (usedNames.has(`${stem}_${counter}${ext}`)) counter++;
      name = `${stem}_${counter}${ext}`;
    }
    usedNames.add(name);
    files[name] = entry.bytes;
  }

  const zipped = zipSync(files, { level: 6 });
  return new Blob([new Uint8Array(zipped)], { type: 'application/zip' });
}

export function triggerDownload(blobOrUrl: Blob | string, fileName: string): void {
  const isString = typeof blobOrUrl === 'string';
  const url = isString ? blobOrUrl : URL.createObjectURL(blobOrUrl);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  if (!isString) {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
