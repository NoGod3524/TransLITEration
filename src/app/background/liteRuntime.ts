/**
 * @file src/app/background/liteRuntime.ts
 * 文件职责：注册网页翻译、自定义接口、本地模型和视频字幕所需的后台消息。
 * 主要内容：接入既有配置事务、标签页状态、翻译取消和离屏页面。
 * 模块边界：不组装其他阅读工具的后台监听，不直接执行翻译或保存凭据。
 */
import {browserCapabilities} from '@/src/platform/browser/capabilities';
import {installExtensionPageMessageListener, type ExtensionPageMessageTarget} from '@/src/platform/offscreen/extensionPageMessaging';
import {createLocalTranslationBackgroundRuntime} from '@/src/features/local-translation/background/runtime';
import {createBackgroundMessageRouter, createBackgroundRuntimeMessageListener, type BackgroundMessageHandler} from '@/src/services/messaging/backgroundRouter';
import {clearTranslationCache, getTranslationCacheStats, translateWithCache} from '@/src/app/translation/runtime';
import {serializeTranslationError} from '@/src/services/translation/errors';
import {config, configReady, getConfigRevision, incrementConfigCount, prepareConfigPatchRequest, prepareConfigSaveRequest, saveConfig} from '@/src/services/config/store';
import {configStorage} from '@/src/platform/storage/configStorageRuntime';
import {installBrowserConfigStorageBroadcast, installBrowserTabBroadcastRuntime} from './configStorageRuntime';
import {createConfigStorageReadHandler} from './handlers/configStorage';
import {createConfigCountIncrementHandler} from './handlers/configCount';
import {createConfigMutationCoordinator, createConfigPersistenceBatchHandler, createConfigPersistenceHandler} from './handlers/configPersistence';
import {createTranslationCacheHandlers, createTranslationCacheInvalidationBroadcaster} from './handlers/translationCache';
import {createFullPageTranslationStateHandlers} from './handlers/fullPageTranslationState';
import {createTranslationCancelHandler, createTranslationRequestFallback, createTranslationRequestRegistry} from './handlers/translation';
import {createOpenOptionsPageHandler} from './handlers/openOptions';
import {isBrowserTabId, TabTranslationStateStore} from './tabTranslationState';
import type {BackgroundRuntimeContext} from './messageRuntimeTypes';

export function startLiteBackgroundApp(): void {
    const capabilities = browserCapabilities;
    const broadcast = installBrowserTabBroadcastRuntime(capabilities.browser);
    const registry = createTranslationRequestRegistry();
    const states = new TabTranslationStateStore();
    const mutations = createConfigMutationCoordinator();
    const isExtensionUrl = (url: string) => url.startsWith(browser.runtime.getURL('/'));
    const persistence = createConfigPersistenceHandler({
        ready: configReady, getCurrentConfig: () => config, getCurrentRevision: getConfigRevision,
        prepareConfigPatchRequest, prepareConfigSaveRequest, saveConfig, runMutation: mutations.run, isExtensionUrl,
    });
    const handlers: BackgroundMessageHandler<BackgroundRuntimeContext>[] = [
        createConfigStorageReadHandler({
            ready: configReady, isExtensionUrl, registerContentReceiver: broadcast.registerContentReceiver,
            read: key => configStorage.getItem(key),
        }),
        createConfigCountIncrementHandler((delta, id) => mutations.run(() => incrementConfigCount(delta, id))),
        persistence,
        createConfigPersistenceBatchHandler(persistence),
        createTranslationCancelHandler(registry),
        ...createTranslationCacheHandlers(clearTranslationCache, getTranslationCacheStats, createTranslationCacheInvalidationBroadcaster({
            ...broadcast, warn: message => console.warn(message),
        })),
        ...createFullPageTranslationStateHandlers({stateStore: states, isTabId: isBrowserTabId, onStateChanged: () => {}}),
        createOpenOptionsPageHandler({
            openDefaultPage: () => browser.runtime.openOptionsPage(),
            openSection: async section => { await browser.tabs.create({url: browser.runtime.getURL('/options.html') + '#' + section}); },
        }),
        ...createLocalTranslationBackgroundRuntime(),
    ];
    const router = createBackgroundMessageRouter(handlers, createTranslationRequestFallback({
        translate: translateWithCache, serializeError: serializeTranslationError, requestRegistry: registry,
    }));
    const listener = createBackgroundRuntimeMessageListener(router, sender => ({sender}) as BackgroundRuntimeContext);
    browser.runtime.onMessage.addListener(listener);
    if (capabilities.browser === 'safari') {
        const remove = installExtensionPageMessageListener(window as unknown as ExtensionPageMessageTarget, listener);
        window.addEventListener('pagehide', remove, {once: true});
    }
    browser.tabs.onRemoved.addListener((tabId: number) => states.delete(tabId));
    installBrowserConfigStorageBroadcast(broadcast);
}
