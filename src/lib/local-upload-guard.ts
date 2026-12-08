import { open, realpath, stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/**
 * Confinement for upload_media file_path (stdio package only).
 *
 * The path is chosen by the model, and a model can be steered by text it reads
 * (inbox messages, comments, post content). A local file uploaded here gets a
 * public URL, so reading an arbitrary path would turn a prompt injection into
 * a file disclosure. A path is accepted only when ALL of these hold:
 *
 * - after resolving symlinks it sits inside an allowed root: the roots listed in
 *   POSTERLY_MCP_UPLOAD_ROOTS (separated like PATH), or by default the user's
 *   Pictures, Movies, Videos, Desktop, Downloads and Documents folders (and the
 *   OneDrive-synced Desktop, Pictures, Documents and Videos folders), the system
 *   temp directory, plus the working directory when that is neither / nor the
 *   home directory;
 * - no path component below the root starts with "." (no dotfiles or dot dirs);
 * - it is a regular file no bigger than the largest accepted upload;
 * - its extension is a supported image or video type, and its first bytes are
 *   a supported type's real signature (the detected type is what gets uploaded,
 *   so a .jpg that is really a WebP is accepted and sent as image/webp).
 */

export const LOCAL_UPLOAD_ROOTS_ENV = 'POSTERLY_MCP_UPLOAD_ROOTS';
// The largest plan video cap (Agency, 4GB). The server enforces the per-plan
// limit on the signed upload; this only stops absurd reads.
export const LOCAL_UPLOAD_MAX_BYTES = 4 * 1024 * 1024 * 1024;

const DEFAULT_HOME_FOLDERS = ['Pictures', 'Movies', 'Videos', 'Desktop', 'Downloads', 'Documents'];
// Windows users with OneDrive folder backup keep these folders under ~/OneDrive.
const ONEDRIVE_HOME_FOLDERS = ['Desktop', 'Pictures', 'Documents', 'Videos'];

const EXTENSION_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
};

const MP4_ATOMS = new Set(['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);

const CANONICAL_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
};

/**
 * The filename to upload under once the bytes proved the type. The server takes
 * the stored extension from the filename and publishing tells images from
 * videos by that extension, so a filename whose extension disagrees with the
 * detected type is rewritten (foo.png that is an MP4 becomes foo.mp4). A
 * filename whose extension already maps to the detected type is kept as is.
 */
export function filenameForDetectedType(filename: string, detectedType: string): string {
  const canonical = CANONICAL_EXTENSIONS[detectedType];
  if (!canonical) return filename;
  const ext = extname(filename).toLowerCase();
  if (ext && EXTENSION_TYPES[ext] === detectedType) return filename;
  const stem = ext ? filename.slice(0, filename.length - ext.length) : filename;
  return `${stem || 'upload'}${canonical}`;
}

export class LocalUploadRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LocalUploadRefused';
  }
}

export interface LocalUploadEnv {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  home?: string;
  tmp?: string;
}

/** The configured or default allowed roots, as given (not yet realpath'd). */
export function localUploadRoots(options: LocalUploadEnv = {}): string[] {
  const env = options.env ?? process.env;
  const configured = String(env[LOCAL_UPLOAD_ROOTS_ENV] || '')
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter((entry) => entry && isAbsolute(entry));
  if (configured.length > 0) return configured;

  const home = options.home ?? homedir();
  const cwd = resolve(options.cwd ?? process.cwd());
  const roots = [
    ...DEFAULT_HOME_FOLDERS.map((folder) => join(home, folder)),
    ...ONEDRIVE_HOME_FOLDERS.map((folder) => join(home, 'OneDrive', folder)),
  ];
  // Other tools often stage exports in the temp directory. Roots that do not
  // exist are skipped at check time, and the check resolves real paths (so
  // macOS /var/folders and /private/var/folders agree). Like the working
  // directory, it is skipped when it resolves to /, the home directory or an
  // ancestor of home (a TMPDIR set that broadly would expose everything).
  const tmp = options.tmp ?? tmpdir();
  if (tmp && !isBroadRoot(tmp, home)) roots.push(tmp);
  // The working directory counts only when it is a project folder: not /, not
  // the home directory, and not an ancestor of home (e.g. /Users), all of which
  // would expose dotfiles' neighbours such as ~/Library or other users' homes.
  if (!isBroadRoot(cwd, home)) roots.push(cwd);
  return roots;
}

function realOrResolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** True when `candidate` is /, the home directory, or an ancestor of home (real paths). */
function isBroadRoot(candidate: string, home: string): boolean {
  const root = realOrResolved(candidate);
  if (root === resolve('/')) return true;
  const homeRel = relative(root, realOrResolved(home));
  return homeRel === '' || (!homeRel.startsWith('..') && !isAbsolute(homeRel));
}

function isInside(root: string, target: string): string | null {
  const rel = relative(root, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  return rel;
}

/** The media type the first bytes prove, or null. */
export function detectMediaType(head: Uint8Array): string | null {
  const b = head;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  const ascii = (start: number, end: number) => String.fromCharCode(...b.subarray(start, end));
  if (b.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'image/gif';
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (b.length >= 12 && MP4_ATOMS.has(ascii(4, 8))) {
    if (ascii(4, 8) === 'ftyp' && ascii(8, 10) === 'qt') return 'video/quicktime';
    return ascii(4, 8) === 'ftyp' ? 'video/mp4' : 'video/quicktime';
  }
  return null;
}

/**
 * Validates `filePath` and reads it. Returns the bytes and the detected type,
 * or throws LocalUploadRefused with a message safe to show the model (it never
 * echoes file contents).
 */
export async function readConfinedLocalMedia(
  filePath: string,
  options: LocalUploadEnv = {},
): Promise<{ buffer: Buffer; contentType: string; realPath: string }> {
  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
    throw new LocalUploadRefused('file_path must be a local file path.');
  }
  const requested = resolve(options.cwd ?? process.cwd(), filePath.trim());
  if (!EXTENSION_TYPES[extname(requested).toLowerCase()]) {
    throw new LocalUploadRefused('file_path must be a JPEG, PNG, GIF, WebP, MP4, MOV or WebM file.');
  }

  let real: string;
  try {
    real = await realpath(requested);
  } catch {
    throw new LocalUploadRefused('That file was not found.');
  }
  if (!EXTENSION_TYPES[extname(real).toLowerCase()]) {
    throw new LocalUploadRefused('file_path must be a JPEG, PNG, GIF, WebP, MP4, MOV or WebM file.');
  }

  const roots = localUploadRoots(options);
  let allowed = false;
  for (const root of roots) {
    let realRoot: string;
    try {
      realRoot = await realpath(root);
    } catch {
      continue;
    }
    const rel = isInside(realRoot, real);
    if (rel === null) continue;
    if (rel.split(sep).some((part) => part.startsWith('.'))) continue;
    allowed = true;
    break;
  }
  if (!allowed) {
    throw new LocalUploadRefused(
      `That path is outside the folders posterly may upload from: your Pictures, Movies, Videos, Desktop, Downloads and Documents folders (including the OneDrive ones), the temp folder, and the project folder the server started in. Move the file into one of those, or set ${LOCAL_UPLOAD_ROOTS_ENV} in the MCP server config to the folders you want to allow. Hidden files and folders are never uploaded.`,
    );
  }

  const info = await stat(real);
  if (!info.isFile()) throw new LocalUploadRefused('file_path must point to a regular file.');
  if (info.size === 0) throw new LocalUploadRefused('That file is empty.');
  if (info.size > LOCAL_UPLOAD_MAX_BYTES) {
    throw new LocalUploadRefused('That file is larger than 4GB, the most upload_media accepts. Your plan may allow less.');
  }

  const handle = await open(real, 'r');
  let buffer: Buffer;
  try {
    buffer = await handle.readFile();
  } catch (error) {
    // Node reads at most 2GB into one buffer. Say so plainly instead of leaking
    // a raw fs error to the model.
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'ERR_FS_FILE_TOO_LARGE' || code === 'ERR_BUFFER_TOO_LARGE') {
      throw new LocalUploadRefused('That file is too large to read into memory here (about 2GB is the most). Use create_signed_upload and PUT the file instead.');
    }
    throw error;
  } finally {
    await handle.close();
  }
  if (buffer.length > LOCAL_UPLOAD_MAX_BYTES) {
    throw new LocalUploadRefused('That file is larger than 4GB, the most upload_media accepts. Your plan may allow less.');
  }
  const detected = detectMediaType(buffer.subarray(0, 16));
  // The bytes decide the type: a .jpg that is really a WebP uploads as WebP.
  // Anything that is not a supported image or video is refused.
  if (!detected) {
    throw new LocalUploadRefused('That file is not a real JPEG, PNG, GIF, WebP, MP4, MOV or WebM file.');
  }
  return { buffer, contentType: detected, realPath: real };
}
