/**
 * HTTP/2 & HTTP/3 chunk-boundary-safe NDJSON stream parser.
 *
 * Uses `TextDecoder('utf-8')` with `{ stream: true }` so multi-byte UTF-8 sequences
 * (e.g. Turkish characters `İ/Ş/Ğ/Ö/Ü/Ç`) split across arbitrary TCP/HTTP2 frames
 * decode cleanly without replacement characters, and buffers incomplete lines across
 * chunks before `JSON.parse`.
 */
export async function consumeNdjsonStream<T>(
  response: Response,
  onFrame: (frame: T) => void,
  signal?: AbortSignal,
): Promise<void> {
  const emitLine = (rawLine: string) => {
    const trimmed = rawLine.trim()
    if (!trimmed) return
    const parsed = JSON.parse(trimmed) as T
    onFrame(parsed)
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text()
    if (signal?.aborted) return
    for (const line of text.split(/\r?\n/)) {
      if (signal?.aborted) return
      emitLine(line)
    }
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  const onAbort = () => {
    reader.cancel().catch(() => {})
  }
  if (signal) {
    if (signal.aborted) {
      await reader.cancel().catch(() => {})
      return
    }
    signal.addEventListener('abort', onAbort, { once: true })
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (signal?.aborted) return
      if (done) break
      if (value) {
        buffer += decoder.decode(value, { stream: true })
        let newlineIdx = buffer.indexOf('\n')
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx)
          buffer = buffer.slice(newlineIdx + 1)
          emitLine(line)
          if (signal?.aborted) return
          newlineIdx = buffer.indexOf('\n')
        }
      }
    }

    buffer += decoder.decode()
    if (!signal?.aborted && buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        if (signal?.aborted) return
        emitLine(line)
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    try {
      reader.releaseLock()
    } catch {
      /* ignore if already released/cancelled */
    }
  }
}
