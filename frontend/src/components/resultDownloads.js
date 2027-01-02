import { parseRateLimit } from '../lib/rateLimit.js';

export async function downloadResultArtifact(file, signal) {
  const response = await fetch(file.href, { signal });
  if (response.status === 429) {
    const body = await response.json().catch(() => null);
    const error = new Error('Too many artifact requests.');
    error.rateLimit = parseRateLimit(response.headers.get('Retry-After'), body, 'reads');
    throw error;
  }
  if (response.status === 404) throw new Error('This artifact is no longer available.');
  if (response.status === 410) throw new Error('This submission has expired.');
  if (!response.ok) throw new Error(`Could not download the artifact (HTTP ${response.status}).`);

  const blob = await response.blob();
  if (signal?.aborted) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Let the browser start reading the object URL before releasing it.
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}
