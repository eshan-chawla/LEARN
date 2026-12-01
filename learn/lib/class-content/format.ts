/** Display helpers for class content (PDFs and videos). */
export function formatFileSize(bytes: number | null) {
  if (!bytes || bytes <= 0) return '—';

  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unitIndex = 0;

  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }

  const decimals = unitIndex === 0 ? 0 : size >= 10 ? 1 : 2;
  return `${size.toFixed(decimals)} ${units[unitIndex]}`;
}

export function formatDuration(duration: number | null) {
  if (!duration || duration < 0) return '—';

  const hours = Math.floor(duration / 3600);
  const minutes = Math.floor((duration % 3600) / 60);
  const seconds = duration % 60;

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }

  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export function getFileNameFromStoragePath(
  storagePath: string | null,
  fallbackTitle: string,
  fallbackExtension = '.pdf'
) {
  if (!storagePath) return `${fallbackTitle}${fallbackExtension}`;
  const segments = storagePath.split('/');
  return segments[segments.length - 1] || `${fallbackTitle}${fallbackExtension}`;
}
