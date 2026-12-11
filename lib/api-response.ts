export class ApiResponseError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Read the JSON object contract used by meeting APIs, including proxy/auth failures. */
export async function readApiResponse(response: Response, operation: string, acceptedStatus?: number) {
  const contentType = response.headers.get('content-type') || '';
  const json = /\bapplication\/(?:[\w.+-]+\+)?json\b/i.test(contentType)
    ? await response.json().catch(() => null) : null;
  const valid = json && typeof json === 'object' && !Array.isArray(json);
  if (valid && (response.ok || response.status === acceptedStatus)) return json;
  if (valid && typeof json.error === 'string' && json.error) throw new ApiResponseError(json.error, response.status);
  if (response.status === 401 || response.redirected) throw new ApiResponseError('Your session has expired. Sign in again and retry.', response.status);
  if (response.status === 413) throw new ApiResponseError('The server rejected the upload size. Check the server upload limit.', response.status);
  if (!response.ok) throw new ApiResponseError(`${operation} (HTTP ${response.status}). Please try again.`, response.status);
  throw new ApiResponseError(`${operation}. The endpoint returned ${contentType || 'an empty or untyped response'} instead of the expected JSON object.`, response.status);
}
