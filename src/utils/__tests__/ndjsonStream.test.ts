import { describe, expect, it } from 'vitest'
import { consumeNdjsonStream } from '@/utils/ndjsonStream'

function makeChunkedResponse(chunks: Uint8Array[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(c)
      }
      controller.close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' },
  })
}

describe('consumeNdjsonStream', () => {
  it('parses multiple lines in one chunk and partial lines across chunks', async () => {
    const enc = new TextEncoder()
    const payload =
      '{"type":"meta","id":1}\n{"type":"stop","name":"KADIKÖY ŞİŞLİ ĞÜÇÖİ"}\n{"type":"done","ok":1}'
    const bytes = enc.encode(payload)

    // Split directly across multi-byte Turkish UTF-8 sequences and JSON boundaries
    const slices: Uint8Array[] = []
    for (let i = 0; i < bytes.length; i += 7) {
      slices.push(bytes.slice(i, i + 7))
    }

    const frames: Array<Record<string, unknown>> = []
    await consumeNdjsonStream<Record<string, unknown>>(makeChunkedResponse(slices), (f) => {
      frames.push(f)
    })

    expect(frames).toEqual([
      { type: 'meta', id: 1 },
      { type: 'stop', name: 'KADIKÖY ŞİŞLİ ĞÜÇÖİ' },
      { type: 'done', ok: 1 },
    ])
  })

  it('stops processing cleanly when AbortSignal fires mid-stream', async () => {
    const enc = new TextEncoder()
    const controller = new AbortController()
    const frames: Array<{ n: number }> = []

    const stream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(enc.encode('{"n":1}\n{"n":2}\n{"n":3}\n'))
        ctrl.close()
      },
    })
    const resp = new Response(stream, { status: 200 })

    await consumeNdjsonStream<{ n: number }>(
      resp,
      (frame) => {
        frames.push(frame)
        if (frame.n === 1) controller.abort()
      },
      controller.signal,
    )

    expect(frames).toEqual([{ n: 1 }])
  })

  it('falls back to response.text() when ReadableStream body is unavailable', async () => {
    const fakeResponse = {
      body: null,
      text: async () => '{"type":"meta"}\n\n{"type":"done"}\n',
    } as unknown as Response

    const frames: Array<{ type: string }> = []
    await consumeNdjsonStream<{ type: string }>(fakeResponse, (f) => frames.push(f))
    expect(frames).toEqual([{ type: 'meta' }, { type: 'done' }])
  })
})
