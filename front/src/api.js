export async function api(path, options = {}) {
  const response = await fetch('/api' + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error?.message || data.detail?.[0]?.msg || '요청을 처리하지 못했습니다. 다시 시도해 주세요.');
  }
  return data;
}
export const key = () => ({ 'Idempotency-Key': crypto.randomUUID() });
