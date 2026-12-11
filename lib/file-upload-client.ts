import { ApiResponseError, readApiResponse } from '@/lib/api-response';

export function formatFileBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2).replace(/\.00$/, '')} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1).replace(/\.0$/, '')} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

function retryable(error: unknown) {
  return !(error instanceof ApiResponseError) || error.status < 400 || error.status >= 500 || [408, 429].includes(error.status);
}

function sendChunk(url: string, bytes: Blob, signal: AbortSignal, report: (loaded: number) => void): Promise<Response> {
  if (typeof XMLHttpRequest === 'undefined') {
    return fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes, signal });
  }
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    const abort = () => request.abort();
    signal.addEventListener('abort', abort, { once: true });
    request.upload.onprogress = event => report(event.loaded);
    request.onloadend = () => signal.removeEventListener('abort', abort);
    request.onerror = () => reject(new TypeError('Upload connection interrupted'));
    request.onabort = () => reject(signal.reason);
    request.onload = () => resolve(new Response(request.responseText || null, {
      status: request.status, headers: { 'Content-Type': request.getResponseHeader('Content-Type') || '' },
    }));
    request.send(bytes);
  });
}

export async function uploadSharedFile(file: File, meetingId: string, progress: (percent: number) => void, signal?: AbortSignal, approvalId?: string) {
  // Let the reservation request finish so a cancellation can always remove it.
  if (signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
  // getRandomValues also works on HTTP development origins.
  const id = crypto.getRandomValues(new Uint8Array(16));
  const requestId = Array.from(id, byte => byte.toString(16).padStart(2, '0')).join('');
  const reserve = async () => {
    const response = await fetch('/api/files/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(90000), body: JSON.stringify({ name: file.name, size: file.size, meetingId, approvalId, requestId }) });
    return readApiResponse(response, 'Unable to start upload');
  };
  const upload = await reserve().catch(error => {
    if (!retryable(error)) throw error;
    return reserve();
  });
  try {
    if (typeof upload.path !== 'string' || !Number.isSafeInteger(upload.chunkBytes) || upload.chunkBytes < 1) {
      throw new Error('The upload server returned an invalid upload configuration.');
    }
    const uploadUrl = '/api/files/upload?path=' + encodeURIComponent(upload.path);
    let chunkBytes = upload.chunkBytes;
    let retries = 0;
    for (let offset = 0; offset < file.size;) {
      if (signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
      const end = Math.min(file.size, offset + chunkBytes);
      let result;
      try {
        const deadline = AbortSignal.timeout(120000);
        const response = await sendChunk(uploadUrl + '&offset=' + offset, file.slice(offset, end),
          signal ? AbortSignal.any([signal, deadline]) : deadline,
          loaded => progress(Math.min(99, Math.floor((offset + loaded) * 100 / file.size))));
        if (response.status === 413 && end - offset > 64 * 1024) {
          await response.body?.cancel();
          chunkBytes = Math.max(64 * 1024, Math.floor((end - offset) / 2));
          continue;
        }
        // A previous request may have committed before its acknowledgement was lost.
        result = await readApiResponse(response, 'Upload failed', 409);
        if (result.offset !== end || (end === file.size && result.ready !== true)) {
          throw new Error('The server did not confirm the uploaded bytes. Please try again.');
        }
      } catch (error) {
        if (!retryable(error) || signal?.aborted) throw error;
        // Reconcile with storage before retransmitting any bytes.
        const check = await fetch(uploadUrl, { cache: 'no-store', signal: AbortSignal.timeout(10000) }).catch(() => null);
        if (check && [401, 403, 404].includes(check.status)) await readApiResponse(check, 'Upload failed');
        const status = check?.ok ? await readApiResponse(check, 'Could not confirm upload').catch(() => null) : null;
        if (status?.offset === end && (end < file.size || status.ready === true)) result = status;
        else {
          if (retries >= 2) throw error;
          await new Promise(resolve => setTimeout(resolve, 250 * ++retries));
          continue;
        }
      }
      retries = 0;
      offset = result.offset;
      progress(end === file.size ? 100 : Math.floor(result.offset / file.size * 100));
    }
    return upload;
  } catch (error) {
    // Release reserved storage after a cancelled or failed upload.
    if (typeof upload.path !== 'string') throw error;
    let removed = false;
    for (let attempt = 0; attempt < 6 && !removed; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, attempt * 100));
      const response = await fetch('/api/files/delete', { method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(10000), body: JSON.stringify({ path: upload.path, partialOnly: true }) }).catch(() => null);
      removed = response?.ok || !!response && [401, 403, 404, 409].includes(response.status);
    }
    if (!removed) console.warn('[upload] Partial file cleanup deferred until reservation expiry.');
    if (error instanceof TypeError) throw new Error('The upload connection was interrupted. Please check your connection and retry.');
    throw error;
  }
}
