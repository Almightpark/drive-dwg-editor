// Google Drive integration: "Open with" state parsing, Google Identity Services token, Drive REST v3 calls.
import { GOOGLE_CLIENT_ID } from './config.ts';

export const SCOPES = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.install';

export type DriveState =
  | { action: 'open'; ids: string[]; userId?: string; resourceKeys: Record<string, string> }
  | { action: 'create'; folderId?: string; userId?: string };

const ID = /^[A-Za-z0-9_-]{1,200}$/;

/**
 * Parse Drive's `state` query parameter. Returns null when there is none (local mode),
 * or { error } when it is present but unusable. IDs are validated before they go into URLs.
 */
export function parseDriveState(search: string): { state: DriveState } | { error: string } | null {
  const raw = new URLSearchParams(search).get('state');
  if (raw === null) return null;
  let s: unknown;
  try { s = JSON.parse(raw); } catch { return { error: 'Drive에서 전달된 state 값이 올바른 JSON이 아닙니다.' }; }
  if (!s || typeof s !== 'object') return { error: 'Drive에서 전달된 state 값이 비어 있습니다.' };
  const o = s as Record<string, unknown>;
  const userId = typeof o.userId === 'string' ? o.userId : undefined;
  if (o.action === 'create') {
    const folderId = typeof o.folderId === 'string' && ID.test(o.folderId) ? o.folderId : undefined;
    return { state: { action: 'create', folderId, userId } };
  }
  if (o.action === 'open') {
    const list = Array.isArray(o.ids) ? o.ids : Array.isArray(o.exportIds) ? o.exportIds : [];
    const ids = list.filter((x): x is string => typeof x === 'string' && ID.test(x));
    if (!ids.length) return { error: 'Drive에서 열 파일 ID를 받지 못했습니다.' };
    const rk = o.resourceKeys && typeof o.resourceKeys === 'object' ? (o.resourceKeys as Record<string, unknown>) : {};
    const resourceKeys = Object.fromEntries(Object.entries(rk).filter(([k, v]) => ID.test(k) && typeof v === 'string')) as Record<string, string>;
    return { state: { action: 'open', ids, userId, resourceKeys } };
  }
  return { error: `알 수 없는 Drive 동작입니다: ${String(o.action)}` };
}

export const clientIdConfigured = () => !GOOGLE_CLIENT_ID.startsWith('YOUR_');

// ---------- Google Identity Services ----------

interface TokenResponse { access_token?: string; expires_in?: number; error?: string; error_description?: string }
interface TokenClient { requestAccessToken(o?: { prompt?: string }): void }

let token: { value: string; expires: number } | null = null;
let gisLoading: Promise<void> | null = null;

function loadGis(): Promise<void> {
  gisLoading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { gisLoading = null; reject(new Error('Google 로그인 스크립트를 불러오지 못했습니다. 네트워크를 확인하세요.')); };
    document.head.appendChild(s);
  });
  return gisLoading;
}

export const signedIn = () => !!token && token.expires > Date.now();
export const signOut = () => { token = null; };

/** Get an access token, opening Google's consent popup if needed. Call from a click handler. */
export async function getToken(loginHint?: string): Promise<string> {
  if (token && token.expires > Date.now() + 60_000) return token.value;
  if (!clientIdConfigured()) throw new Error('OAuth 클라이언트 ID가 설정되지 않았습니다. config 파일에 클라이언트 ID를 넣으세요 (SETUP.md 참고).');
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPES,
      ...(loginHint ? { login_hint: loginHint } : {}),
      callback: (r: TokenResponse) => {
        if (r.error || !r.access_token) return reject(new Error(`Google 인증 실패: ${r.error_description || r.error || '토큰 없음'}`));
        token = { value: r.access_token, expires: Date.now() + (r.expires_in ?? 3600) * 1000 };
        resolve(r.access_token);
      },
      error_callback: (e: { type?: string }) =>
        reject(new Error(e.type === 'popup_closed' ? '로그인 창이 닫혔습니다.' : e.type === 'popup_failed_to_open' ? '로그인 팝업이 차단되었습니다. 팝업을 허용해 주세요.' : 'Google 로그인에 실패했습니다.')),
    });
    client.requestAccessToken({ prompt: token ? '' : undefined });
  });
}

// ---------- Drive REST v3 ----------

export interface DriveFile { id: string; name: string; mimeType: string; parents?: string[]; size?: string; webViewLink?: string }

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

export async function driveError(res: Response): Promise<Error> {
  let detail = '';
  try { detail = (await res.json())?.error?.message ?? ''; } catch { /* body not JSON */ }
  if (res.status === 401) { signOut(); return new Error('Google 인증이 만료되었거나 유효하지 않습니다. 다시 로그인하세요.'); }
  if (res.status === 403) return new Error(`이 파일에 접근할 권한이 없습니다. Drive에서 "연결 앱으로 열기"로 다시 열거나 소유자에게 권한을 요청하세요. (${detail || '403'})`);
  if (res.status === 404) return new Error('파일을 찾을 수 없습니다. 삭제되었거나 이 계정으로는 볼 수 없는 파일입니다. (404)');
  return new Error(`Drive 요청 실패 (${res.status}) ${detail}`);
}

async function call(url: string, init: RequestInit = {}, resourceKey?: string): Promise<Response> {
  const t = await getToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${t}`);
  if (resourceKey) headers.set('X-Goog-Drive-Resource-Keys', resourceKey);
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) throw await driveError(res);
  return res;
}

export async function getFile(id: string, resourceKey?: string): Promise<{ meta: DriveFile; bytes: ArrayBuffer }> {
  const rk = resourceKey ? `${id}/${resourceKey}` : undefined;
  const meta = (await (await call(`${API}/${id}?fields=id,name,mimeType,parents,size,webViewLink&supportsAllDrives=true`, {}, rk)).json()) as DriveFile;
  const bytes = await (await call(`${API}/${id}?alt=media&supportsAllDrives=true`, {}, rk)).arrayBuffer();
  return { meta, bytes };
}

/** Create a new file (never overwrites) with a multipart upload. */
export async function uploadNew(name: string, mimeType: string, body: string, parent?: string): Promise<DriveFile> {
  const boundary = 'dwgedit' + Math.random().toString(36).slice(2);
  const meta = { name, mimeType, ...(parent ? { parents: [parent] } : {}) };
  const blob = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`, body, `\r\n--${boundary}--`,
  ]);
  const res = await call(`${UPLOAD}?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink,parents`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: blob,
  });
  return res.json();
}

// ---------- Google Picker (choose a Drive file from inside the app) ----------

// Project number: lets drive.file grant this app access to the file the user picks.
const APP_ID = GOOGLE_CLIENT_ID.split('-')[0];
const PICK_MIMES = 'image/vnd.dwg,application/acad,image/x-dwg,application/dwg,application/dxf,image/vnd.dxf,image/x-dxf,application/octet-stream';
declare const gapi: { load(n: string, cb: () => void): void };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const google: any;
let pickerLoading: Promise<void> | null = null;

function loadPicker(): Promise<void> {
  pickerLoading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://apis.google.com/js/api.js';
    s.onload = () => gapi.load('picker', () => resolve());
    s.onerror = () => { pickerLoading = null; reject(new Error('Google Drive 선택 창을 불러오지 못했습니다. 네트워크를 확인하세요.')); };
    document.head.appendChild(s);
  });
  return pickerLoading;
}

/** Show Google's Drive file picker. Resolves with the chosen file, or null if cancelled. Call from a click handler. */
export async function pickDriveFile(): Promise<{ id: string; resourceKey?: string } | null> {
  const t = await getToken();
  await loadPicker();
  const P = google.picker;
  return new Promise((resolve) => {
    const mine = new P.DocsView(P.ViewId.DOCS).setMimeTypes(PICK_MIMES).setIncludeFolders(true).setMode(P.DocsViewMode.LIST);
    const shared = new P.DocsView(P.ViewId.DOCS).setMimeTypes(PICK_MIMES).setIncludeFolders(true).setEnableDrives(true).setMode(P.DocsViewMode.LIST);
    new P.PickerBuilder()
      .setOAuthToken(t)
      .setAppId(APP_ID)
      .setLocale('ko')
      .setTitle('Drive에서 DWG/DXF 파일 선택')
      .addView(mine)
      .addView(shared)
      .enableFeature(P.Feature.SUPPORT_DRIVES)
      .setCallback((d: { action: string; docs?: { id: string; resourceKey?: string }[] }) => {
        if (d.action === P.Action.PICKED && d.docs?.[0]) resolve({ id: d.docs[0].id, resourceKey: d.docs[0].resourceKey });
        else if (d.action === P.Action.CANCEL) resolve(null);
      })
      .build()
      .setVisible(true);
  });
}
