import { randomBytes } from 'node:crypto';
import { bridgePage as engineBridgePage, localEngineScriptTag } from './EnginePage.js';
import { VENDOR_SERVE_PATH, VENDOR_CDN_URL, vendorAssetResponse, ensureVendorAsset } from './VendorAssetCache.js';

/**
 * Audio backend that drives Strudel's WebAudio engine in a browser tab.
 *
 * The TUI cannot produce sound itself, so this serves a small page on
 * 127.0.0.1 that loads @strudel/web and connects back over WebSocket. The
 * TUI pushes play/stop over that socket, which makes live editing work: a
 * new pattern replaces the running one without touching the browser again.
 *
 * Browsers refuse to start audio without a user gesture, so the page shows
 * an "Enable audio" button once; code sent before that is queued and played
 * as soon as the user clicks.
 */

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

  /** Starts the local server. Does not open a browser yet. */
  start(): void {
    if (this._server) return;

    // Warm the vendor cache in the background so the first page load is local.
    void ensureVendorAsset().catch(() => {
      // Offline first start: the route retries when the page actually loads.
    });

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
            // First run offline or CDN unreachable from this machine: hand the
            // browser the pinned CDN URL directly — its SRI hash still applies.
            return Response.redirect(VENDOR_CDN_URL, 302);
          }
        }
        if (url.pathname === '/') {
          return new Response(engineBridgePage(this._token, localEngineScriptTag()), {
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
        return new Response('not found', { status: 404 });
      },
      websocket: {
        open: (ws) => {
          // Latest tab wins; a stale tab would race play/stop otherwise.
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

  /**
   * Plays code in the connected tab, or queues it until the user enables
   * audio there. Returns true if it was sent immediately.
   */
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

  /** Opens the bridge page in the default browser. */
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
