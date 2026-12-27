import { randomBytes } from 'node:crypto';
import { bridgePage as engineBridgePage, localEngineScriptTag } from './EnginePage.js';
import { VENDOR_SERVE_PATH, VENDOR_CDN_URL, vendorAssetResponse, ensureVendorAsset } from './VendorAssetCache.js';

export type BridgeStatus =
  | { type: 'waiting' }
  | { type: 'ready' }
  | { type: 'playing' }
  | { type: 'stopped' }
  | { type: 'error'; error: string }
  | { type: 'disconnected' };

export type BridgeStatusHandler = (status: BridgeStatus) => void;

interface BridgeSocketData {
  authorized: boolean;
}

const BRIDGE_PAGE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8' } as const;

export class BrowserBridge {
  private _server: ReturnType<typeof Bun.serve> | null = null;
  private _client: Bun.ServerWebSocket<BridgeSocketData> | null = null;
  private _clientReady = false;
  private _pendingCode: string | null = null;
  private readonly _token: string = randomBytes(16).toString('hex');
  private readonly _onStatus: BridgeStatusHandler;

  constructor(onStatus: BridgeStatusHandler) {
    this._onStatus = onStatus;
  }

  start(): void {
    if (this._server) return;

    void ensureVendorAsset().catch(() => {
      // The vendor route retries when the page loads.
    });

    const page = engineBridgePage(this._token, localEngineScriptTag());

    this._server = Bun.serve<BridgeSocketData, never>({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async (req, server) => {
        const url = new URL(req.url);
        if (url.pathname === '/ws') {
          if (url.searchParams.get('token') !== this._token) {
            return new Response('forbidden', { status: 403 });
          }
          if (server.upgrade(req, { data: { authorized: true } })) {
            return undefined as unknown as Response;
          }
          return new Response('upgrade failed', { status: 400 });
        }
        if (url.pathname === VENDOR_SERVE_PATH) {
          try {
            return await vendorAssetResponse();
          } catch {
            return Response.redirect(VENDOR_CDN_URL, 302);
          }
        }
        if (url.pathname === '/') {
          return new Response(page, { headers: BRIDGE_PAGE_HEADERS });
        }
        return new Response('not found', { status: 404 });
      },
      websocket: {
        open: (ws) => {
          if (this._client) {
            try {
              this._client.close();
            } catch {
              // Already gone.
            }
          }
          this._client = ws;
          this._clientReady = false;
        },
        message: (_ws, raw) => this._handleMessage(String(raw)),
        close: (ws) => {
          if (this._client === ws) {
            this._client = null;
            this._clientReady = false;
            this._onStatus({ type: 'disconnected' });
          }
        },
      },
    });
  }

  get url(): string {
    if (!this._server) throw new Error('BrowserBridge is not started');
    return `http://127.0.0.1:${this._server.port}/`;
  }

  get hasReadyClient(): boolean {
    return this._client !== null && this._clientReady;
  }

  get hasClient(): boolean {
    return this._client !== null;
  }

  /** Returns true when sent immediately; otherwise the code is queued for the next ready client. */
  play(code: string): boolean {
    if (this._client && this._clientReady) {
      this._client.send(JSON.stringify({ type: 'play', code }));
      return true;
    }
    this._pendingCode = code;
    return false;
  }

  stop(): void {
    this._pendingCode = null;
    if (this._client && this._clientReady) {
      this._client.send(JSON.stringify({ type: 'stop' }));
    }
  }

  shutdown(): void {
    if (this._client) {
      try {
        this._client.send(JSON.stringify({ type: 'shutdown' }));
        this._client.close();
      } catch {
        // Already gone.
      }
      this._client = null;
    }
    this._clientReady = false;
    this._pendingCode = null;
    this._server?.stop(true);
    this._server = null;
  }

  openBrowser(): void {
    const url = this.url;
    const cmd =
      process.platform === 'darwin'
        ? ['open', url]
        : process.platform === 'win32'
          ? ['cmd', '/c', 'start', '', url]
          : ['xdg-open', url];
    Bun.spawn(cmd, { stdout: 'ignore', stderr: 'ignore' });
  }

  private _handleMessage(raw: string): void {
    let msg: { type?: string; error?: string };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    switch (msg.type) {
      case 'ready': {
        this._clientReady = true;
        this._onStatus({ type: 'ready' });
        if (this._pendingCode !== null) {
          const code = this._pendingCode;
          this._pendingCode = null;
          this._client?.send(JSON.stringify({ type: 'play', code }));
        }
        break;
      }
      case 'playing':
        this._onStatus({ type: 'playing' });
        break;
      case 'stopped':
        this._onStatus({ type: 'stopped' });
        break;
      case 'error':
        this._onStatus({ type: 'error', error: msg.error ?? 'unknown error' });
        break;
    }
  }
}
