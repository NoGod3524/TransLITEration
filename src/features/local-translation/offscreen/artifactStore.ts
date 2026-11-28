/**
 * @file src/features/local-translation/offscreen/artifactStore.ts
 *
 * 文件职责：保存本地翻译模型的分块文件并执行可恢复的多源下载。
 * 主要内容：固定版本与 SHA-256 校验、流式写入、Range 续传、来源回退；从缓存键恢复进度，分批读取已校验的离线文件，并让 Transformers.js 按 Blob 一次读入模型字节。
 * 模块边界：只操作专属 Cache Storage，不保存页面状态、不初始化推理引擎，也不向下载源发送翻译文本。
 */
import {huggingFaceDownloadOrigins} from '@/src/platform/http/modelDownloads';
import {cancelUnreadResponseBody} from '@/src/platform/http/runtime';
import {sha256} from '@noble/hashes/sha256';
import frozenArtifacts from '@/src/core/config/localTranslationArtifacts.json';
import {getLocalTranslationModel} from '@/src/core/config/localTranslation';

export interface TranslationArtifact {
    repo: string;
    revision: string;
    path: string;
    size: number;
    sha256: string;
}
export const LOCAL_MODEL_CACHE = 'fluent-read-local-models-v2';
export const MODEL_CHUNK_SIZE = 4 * 1024 * 1024;
const MODEL_CHUNK_READ_BATCH = 4;
const OFFICIAL_ORIGIN = 'https://huggingface.co';
const metadata = frozenArtifacts as Record<string, {revision: string; files: Omit<TranslationArtifact, 'repo' | 'revision'>[]}>;

export function getTranslationArtifacts(model: unknown): TranslationArtifact[] {
    return getLocalTranslationModel(model).repositories.flatMap((repo) => {
        const entry = metadata[repo];
        return entry ? entry.files.map((file) => ({...file, repo, revision: entry.revision})) : [];
    });
}

export function artifactUrl(file: TranslationArtifact): string {
    return `${OFFICIAL_ORIGIN}/${file.repo}/resolve/${file.revision}/${file.path}`;
}
function chunkKey(file: TranslationArtifact, index: number): string {
    return `${artifactUrl(file)}?fluent-read-part=${index}`;
}
function receiptKey(file: TranslationArtifact): string {
    return `${artifactUrl(file)}?fluent-read-verified=${file.sha256}`;
}
function abortIfNeeded(signal?: AbortSignal): void {
    if (signal?.aborted) throw new DOMException('Download paused', 'AbortError');
}

function hasAllChunks(file: TranslationArtifact, keys: ReadonlySet<string>): boolean {
    for (let index = 0; index < Math.ceil(file.size / MODEL_CHUNK_SIZE); index++) {
        if (!keys.has(chunkKey(file, index))) return false;
    }
    return true;
}

/** 收据只能证明写入时校验成功；分块后来被清理时必须重新下载。 */
export async function artifactComplete(file: TranslationArtifact): Promise<boolean> {
    const cache = await caches.open(LOCAL_MODEL_CACHE);
    const receipt = await cache.match(receiptKey(file));
    if (!receipt) return false;
    cancelUnreadResponseBody(receipt);
    // 单次列举该文件的分块键，不读模型内容，也不遍历其他模型。
    const keys = new Set((await cache.keys(artifactUrl(file), {ignoreSearch: true})).map(request => request.url));
    return hasAllChunks(file, keys);
}

export async function artifactDownloadedBytes(file: TranslationArtifact, openedCache?: Cache): Promise<number> {
    const cache = openedCache ?? await caches.open(LOCAL_MODEL_CACHE);
    let bytes = 0;
    for (let index = 0; bytes < file.size; index++) {
        const part = await cache.match(chunkKey(file, index));
        if (!part) break;
        const size = Number(part.headers.get('Content-Length'));
        cancelUnreadResponseBody(part);
        if (size !== Math.min(MODEL_CHUNK_SIZE, file.size - bytes)) break;
        bytes += size;
    }
    return bytes;
}

/** 完整文件与未下载文件可直接按键检查，只有可续传的分块需要再读长度。 */
export async function readTranslationArtifactProgress(file: TranslationArtifact, cache: Cache, keys: ReadonlySet<string>) {
    if (keys.has(receiptKey(file)) && hasAllChunks(file, keys)) return {complete: true, downloadedBytes: file.size};
    const downloadedBytes = keys.has(chunkKey(file, 0)) ? await artifactDownloadedBytes(file, cache) : 0;
    return {complete: false, downloadedBytes};
}

/** 撤销单文件收据但保留全部分块，供显式重试重新计算哈希。 */
export async function invalidateTranslationArtifactReceipt(file: TranslationArtifact): Promise<void> {
    const cache = await caches.open(LOCAL_MODEL_CACHE);
    await cache.delete(receiptKey(file));
}

export async function removeTranslationArtifact(file: TranslationArtifact): Promise<void> {
    const cache = await caches.open(LOCAL_MODEL_CACHE);
    await cache.delete(receiptKey(file));
    for (let index = 0; index < Math.ceil(file.size / MODEL_CHUNK_SIZE); index++) {
        await cache.delete(chunkKey(file, index));
    }
}

/** 一次检查收据，按索引分批读磁盘 Blob，组装阶段不创建模型大小的 JS 缓冲。 */
async function readVerifiedArtifactBlob(file: TranslationArtifact): Promise<Blob | undefined> {
    const cache = await caches.open(LOCAL_MODEL_CACHE);
    const receipt = await cache.match(receiptKey(file));
    if (!receipt) return undefined;
    cancelUnreadResponseBody(receipt);
    const parts: Blob[] = [];
    const chunkCount = Math.ceil(file.size / MODEL_CHUNK_SIZE);
    for (let first = 0; first < chunkCount; first += MODEL_CHUNK_READ_BATCH) {
        const count = Math.min(MODEL_CHUNK_READ_BATCH, chunkCount - first);
        const batch = await Promise.all(Array.from({length: count}, async (_, offset) => {
            const part = await cache.match(chunkKey(file, first + offset));
            if (!part) throw new Error('LOCAL_TRANSLATION_NOT_DOWNLOADED');
            return part.blob();
        }));
        parts.push(...batch);
    }
    const blob = new Blob(parts, {type: file.path.endsWith('.json') ? 'application/json' : 'application/octet-stream'});
    if (blob.size !== file.size) throw new Error('LOCAL_TRANSLATION_INTEGRITY');
    return blob;
}

export async function translationArtifactBlob(file: TranslationArtifact): Promise<Blob> {
    const blob = await readVerifiedArtifactBlob(file);
    if (!blob) throw new Error('LOCAL_TRANSLATION_NOT_DOWNLOADED');
    return blob;
}

/** Transformers.js can only read our verified files; it cannot download on inference. */
export async function matchTranslationArtifact(request: string | Request): Promise<Response | undefined> {
    const key = typeof request === 'string' ? request : request.url;
    for (const [repo, entry] of Object.entries(metadata)) {
        const file = entry.files.find((file) => key === artifactUrl({...file, repo, revision: entry.revision}));
        if (file) {
            const blob = await readVerifiedArtifactBlob({...file, repo, revision: entry.revision});
            if (!blob) return undefined;
            const response = new Response(blob, {headers: {'Content-Length': String(file.size)}});
            // Transformers.js 按整文件读取。直接从已知大小的 Blob 取字节，并保持响应体只能消费一次。
            response.arrayBuffer = () => {
                if (response.bodyUsed || response.body!.locked) return Response.prototype.arrayBuffer.call(response);
                cancelUnreadResponseBody(response);
                return blob.arrayBuffer();
            };
            return response;
        }
    }
    return undefined;
}

async function verifyArtifact(file: TranslationArtifact, signal: AbortSignal): Promise<void> {
    const cache = await caches.open(LOCAL_MODEL_CACHE);
    const digest = sha256.create();
    for (let index = 0; index < Math.ceil(file.size / MODEL_CHUNK_SIZE); index++) {
        abortIfNeeded(signal);
        const part = await cache.match(chunkKey(file, index));
        if (!part) throw new Error('LOCAL_TRANSLATION_INTEGRITY');
        digest.update(new Uint8Array(await part.arrayBuffer()));
    }
    const hash = Array.from(digest.digest(), (value) => value.toString(16).padStart(2, '0')).join('');
    if (hash !== file.sha256) {
        await removeTranslationArtifact(file);
        throw new Error('LOCAL_TRANSLATION_INTEGRITY');
    }
    abortIfNeeded(signal);
    await cache.put(receiptKey(file), new Response(JSON.stringify({size: file.size, sha256: file.sha256})));
    abortIfNeeded(signal);
}

async function receiveArtifact(
    file: TranslationArtifact,
    origin: string,
    signal: AbortSignal,
    progress: (bytes: number, verifying: boolean) => void,
): Promise<void> {
    const cache = await caches.open(LOCAL_MODEL_CACHE);
    let offset = await artifactDownloadedBytes(file);
    if (offset === file.size) {
        progress(offset, true);
        await verifyArtifact(file, signal);
        return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, {once: true});
    let timer: ReturnType<typeof setTimeout> | undefined;
    const armTimeout = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(abort, ms);
    };
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let response: Response | undefined;
    try {
        abortIfNeeded(signal);
        armTimeout(15_000);
        response = await fetch(artifactUrl(file).replace(OFFICIAL_ORIGIN, origin), {
            signal: controller.signal,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            headers: offset ? {Range: `bytes=${offset}-`} : {},
        });
        if (!response.ok || !response.body) throw new Error('LOCAL_TRANSLATION_NETWORK');
        if (response.status === 206) {
            const range = /^bytes (\d+)-(\d+)\/(\d+)$/u.exec(response.headers.get('Content-Range') || '');
            if (!range || Number(range[1]) !== offset || Number(range[2]) !== file.size - 1 || Number(range[3]) !== file.size) {
                throw new Error('LOCAL_TRANSLATION_INTEGRITY');
            }
        } else if (response.status === 200 && offset) {
            // Some sources ignore Range. Replacing chunks from zero keeps the cache coherent.
            await removeTranslationArtifact(file);
            offset = 0;
        } else if (response.status !== 200) {
            throw new Error('LOCAL_TRANSLATION_NETWORK');
        }
        reader = response.body.getReader();
        let buffer = new Uint8Array(Math.min(MODEL_CHUNK_SIZE, file.size - offset));
        let filled = 0;
        let index = offset / MODEL_CHUNK_SIZE;
        while (true) {
            abortIfNeeded(signal);
            armTimeout(45_000);
            const {done, value} = await reader.read();
            clearTimeout(timer);
            if (done) break;
            if (offset + filled + value.byteLength > file.size) throw new Error('LOCAL_TRANSLATION_INTEGRITY');
            let cursor = 0;
            while (cursor < value.byteLength) {
                const count = Math.min(buffer.byteLength - filled, value.byteLength - cursor);
                buffer.set(value.subarray(cursor, cursor + count), filled);
                cursor += count;
                filled += count;
                if (filled === buffer.byteLength) {
                    abortIfNeeded(signal);
                    await cache.put(chunkKey(file, index++), new Response(buffer, {
                        headers: {'Content-Length': String(filled)},
                    }));
                    offset += filled;
                    filled = 0;
                    buffer = new Uint8Array(Math.min(MODEL_CHUNK_SIZE, file.size - offset));
                }
            }
            progress(offset + filled, false);
        }
        if (offset !== file.size) throw new Error('LOCAL_TRANSLATION_NETWORK');
        progress(offset, true);
        await verifyArtifact(file, signal);
    } finally {
        clearTimeout(timer);
        controller.abort();
        if (reader) void reader.cancel().catch(() => undefined);
        else if (response) cancelUnreadResponseBody(response);
        reader?.releaseLock();
        signal.removeEventListener('abort', abort);
    }
}

export async function downloadTranslationArtifact(
    file: TranslationArtifact,
    signal: AbortSignal,
    progress: (bytes: number, verifying: boolean) => void,
): Promise<void> {
    abortIfNeeded(signal);
    const complete = await artifactComplete(file);
    abortIfNeeded(signal);
    if (complete) { progress(file.size, false); return; }
    // 旧收据可能指向缺块；修复期间不能让其他读取者看到未经重新校验的文件。
    await invalidateTranslationArtifactReceipt(file);
    abortIfNeeded(signal);
    const sources = huggingFaceDownloadOrigins();
    let lastError: unknown;
    for (const origin of sources) {
        abortIfNeeded(signal);
        try {
            await receiveArtifact(file, origin, signal, progress);
            return;
        } catch (error) {
            abortIfNeeded(signal);
            if (error instanceof Error && error.name === 'QuotaExceededError') throw error;
            lastError = error;
        }
    }
    throw lastError;
}
