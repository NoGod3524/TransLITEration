/**
 * @file src/app/offscreen/liteRuntime.ts
 * 文件职责：在扩展离屏文档中托管本地翻译模型和下载。
 * 主要内容：转发下载进度，复用可信消息解析和取消，并在离页时释放 Worker。
 * 模块边界：只装配本地翻译，不持有网页 UI、配置或供应商凭据。
 */
import {browserCapabilities} from '@/src/platform/browser/capabilities';
import {createCoalescedDownloadNotifier} from '@/src/core/download/progress';
import {OFFSCREEN_CANCEL_LOCAL_TRANSLATION_MESSAGE_TYPE, OFFSCREEN_READY_MESSAGE_TYPE} from '@/src/platform/offscreen/client';
import {createExtensionPageRuntime, installExtensionPageMessageListener, type ExtensionPageMessageTarget} from '@/src/platform/offscreen/extensionPageMessaging';
import {
    configureLocalTranslationDownloadNotifications, disposeLocalTranslationWorker, getLocalTranslationModelStatus,
    pauseLocalTranslationModelDownload, prepareLocalTranslationModel, removeLocalTranslationModel, translateLocalText,
} from '@/src/features/local-translation/offscreen/translation';
import {createOffscreenMessageListener} from './messageRouter';

const messages = new Set([
    OFFSCREEN_READY_MESSAGE_TYPE, OFFSCREEN_CANCEL_LOCAL_TRANSLATION_MESSAGE_TYPE, 'LOCAL_TRANSLATION_TRANSLATE',
    'LOCAL_TRANSLATION_PREPARE', 'LOCAL_TRANSLATION_PAUSE', 'LOCAL_TRANSLATION_STATUS', 'LOCAL_TRANSLATION_REMOVE_MODEL',
]);

export function startLiteOffscreenApp(): void {
    const safari = browserCapabilities.browser === 'safari';
    const runtime = safari
        ? createExtensionPageRuntime(() => chrome.runtime, () => window.parent === window ? undefined : window.parent as unknown as ExtensionPageMessageTarget, () => location.href)
        : chrome.runtime;
    const progress = createCoalescedDownloadNotifier(snapshot => new Promise<void>(resolve => {
        try {
            runtime.sendMessage({type: 'fluentReadLocalTranslationDownloadProgress', snapshot}, () => {
                void runtime.lastError;
                resolve();
            });
        } catch { resolve(); }
    }));
    configureLocalTranslationDownloadNotifications(progress.notify);
    const unavailable = () => Promise.reject(new Error('LOCAL_TRANSLATION_UNAVAILABLE'));
    const route = createOffscreenMessageListener({
        runtimeId: chrome.runtime.id,
        translate: unavailable, fetchImage: unavailable, translateImage: unavailable, translateArea: unavailable,
        downloadOcrLanguages: unavailable, ttsPlayer: {play: unavailable, stop: () => false, seek: () => false},
        localTranslation: {
            translate: translateLocalText,
            prepare: request => prepareLocalTranslationModel(request.model),
            pause: request => pauseLocalTranslationModelDownload(request.model),
            removeModel: request => removeLocalTranslationModel(request.model),
            status: getLocalTranslationModelStatus,
            dispose: disposeLocalTranslationWorker,
        },
    });
    const listener: typeof route = (message, sender, reply) => {
        const type = (message as {type?: unknown} | null)?.type;
        return typeof type === 'string' && messages.has(type) && route(message, sender, reply);
    };
    chrome.runtime.onMessage.addListener(listener);
    const remove = safari ? installExtensionPageMessageListener(window as unknown as ExtensionPageMessageTarget, listener) : undefined;
    window.addEventListener('pagehide', () => {
        remove?.();
        progress.dispose();
        disposeLocalTranslationWorker();
    }, {once: true});
}
