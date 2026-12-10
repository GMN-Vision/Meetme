export const PREVIEW_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  opus: 'audio/ogg',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  pdf: 'application/pdf',
};

export function sharedFileExtension(name: unknown) {
  return typeof name === 'string' ? name.split('.').pop()?.toLowerCase() || '' : '';
}

export function sharedFileResponseHeaders(name: string, request?: Request): Record<string, string> {
  const extension = sharedFileExtension(name);
  const preview = request && new URL(request.url).searchParams.get('preview') === '1';
  const htmlPreview = preview && (extension === 'html' || extension === 'htm') && request.headers.get('sec-fetch-dest') === 'iframe';
  const mediaType = preview && Object.prototype.hasOwnProperty.call(PREVIEW_TYPES, extension)
    ? PREVIEW_TYPES[extension] : undefined;
  return {
    'Content-Type': htmlPreview ? 'text/html' : mediaType || 'application/octet-stream',
    'Content-Disposition': `${htmlPreview || mediaType ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(htmlPreview ? {
      'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
      'Referrer-Policy': 'no-referrer',
    } : {}),
  };
}

const PRESENTATION_EXTENSIONS = [
  'ppt', 'pptx', 'pps', 'ppsx', 'odp',
];

const OFFICE_EXTENSIONS = [
  'doc', 'docx', 'docm', 'odt', 'rtf', 'txt',
  'xps',
  'xls', 'xlsx', 'xlsm', 'ods', 'csv', 'tsv',
];

export function getPresentationKind(
  name: unknown,
): 'media' | 'image' | 'slides' | 'pdf' | 'html' | 'office' | null {
  const extension = sharedFileExtension(name);

  if (PRESENTATION_EXTENSIONS.includes(extension)) return 'slides';

  const mime = PREVIEW_TYPES[extension];

  if (mime?.startsWith('audio/') || mime?.startsWith('video/')) {
    return 'media';
  }

  if (mime?.startsWith('image/')) return 'image';

  if (extension === 'pdf') return 'pdf';
  if (extension === 'html' || extension === 'htm') return 'html';

  if (OFFICE_EXTENSIONS.includes(extension)) return 'office';

  return null;
}
