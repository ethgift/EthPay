import type { HttpRequest, HttpResponse, HttpTransport } from '../types';

/** A made-up string in the shape of a key. It opens nothing. */
export const TEST_KEY = `sk-ant-api03-${'t'.repeat(40)}`;

export function response(status: number, body: string, headers: Record<string, string> = {}): HttpResponse {
  const bytes = new TextEncoder().encode(body);
  return {
    status,
    header: (name) => headers[name.toLowerCase()] ?? null,
    text: async () => body,
    async *chunks() {
      // In small pieces, as a network would deliver them.
      for (let i = 0; i < bytes.length; i += 37) yield bytes.subarray(i, i + 37);
    },
  };
}

/** Server-sent events from a list of JSON events, the way the providers write them. */
export function sse(events: object[], named = true): string {
  return events.map((e) => `${named ? `event: ${(e as { type: string }).type}\n` : ''}data: ${JSON.stringify(e)}\n\n`).join('');
}

/** A transport that answers from a queue and remembers what it was asked. */
export function fakeTransport(answers: (HttpResponse | Error)[]): { transport: HttpTransport; requests: HttpRequest[] } {
  const requests: HttpRequest[] = [];
  const transport: HttpTransport = async (req) => {
    requests.push(req);
    const next = answers.shift();
    if (!next) throw new Error('No answer queued.');
    if (next instanceof Error) throw next;
    return next;
  };
  return { transport, requests };
}
