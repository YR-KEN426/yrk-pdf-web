/** Hands a finished file to the browser. */
export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // Some browsers read it after the click returns.
}

/** Lets the page show how far the work is, and react to a click. */
export const breathe = (): Promise<void> => new Promise(resolve => { setTimeout(resolve); });

export const baseName = (name: string): string => name.replace(/\.(pdf|ai|dwg|dxf)$/i, '') || 'document';
