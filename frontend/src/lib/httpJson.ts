import https from 'https';
import zlib from 'zlib';
import type { IncomingHttpHeaders } from 'http';
import type { Readable } from 'stream';

export const NexaFreight_UA = 'NexaFreight-OSINT/1.0 (+https://github.com/simplifaisoul/NexaFreight)';

export interface RequestOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
}

interface RawResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

function request(url: string, { timeoutMs = 20000, headers = {} }: RequestOptions): Promise<RawResponse> {
  return new Promise<RawResponse>((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: { 'User-Agent': NexaFreight_UA, Accept: 'application/json', 'Accept-Language': 'en', ...headers },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;

        if (status >= 400) {
          res.resume();
          reject(new Error(`HTTP ${status}`));
          return;
        }

        if (status === 304) {
          res.resume();
          resolve({ status, headers: res.headers, body: '' });
          return;
        }

        const encoding = (res.headers['content-encoding'] || '').toLowerCase();
        let stream: Readable = res;
        if (encoding === 'gzip') stream = res.pipe(zlib.createGunzip());
        else if (encoding === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (encoding === 'br') stream = res.pipe(zlib.createBrotliDecompress());

        let body = '';
        stream.setEncoding('utf8');
        stream.on('data', (chunk: string) => { body += chunk; });
        stream.on('error', reject);
        stream.on('end', () => resolve({ status, headers: res.headers, body }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('Upstream timed out')));
    req.on('error', reject);
  });
}

export type RequestTransport = (url: string, opts: RequestOptions) => Promise<RawResponse>;
let activeTransport: RequestTransport = request;
export function setRequestTransport(t: RequestTransport | null) {
  activeTransport = t || request;
}

export async function httpText(url: string, opts: RequestOptions = {}): Promise<string> {
  return (await activeTransport(url, opts)).body;
}

export async function httpJson<T>(url: string, opts: RequestOptions = {}): Promise<T> {
  return JSON.parse(await httpText(url, opts)) as T;
}

export interface Validators {
  etag?: string;
  lastModified?: string;
}

export interface ConditionalResult extends Validators {
  changed: boolean;
  body: string | null;
}

export async function httpConditional(
  url: string,
  { etag, lastModified, ...opts }: RequestOptions & Validators = {},
): Promise<ConditionalResult> {
  const conditional: Record<string, string> = {};
  if (etag) conditional['If-None-Match'] = etag;
  if (lastModified) conditional['If-Modified-Since'] = lastModified;

  const res = await activeTransport(url, { ...opts, headers: { ...opts.headers, ...conditional } });

  const next: Validators = {
    etag: typeof res.headers.etag === 'string' ? res.headers.etag : etag,
    lastModified: typeof res.headers['last-modified'] === 'string' ? res.headers['last-modified'] : lastModified,
  };

  if (res.status === 304) return { changed: false, body: null, ...next };
  return { changed: true, body: res.body, ...next };
}

export async function optional<T>(p: Promise<T>): Promise<T | null> {
  try { return await p; } catch { return null; }
}
