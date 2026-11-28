/**
 * @file src/app/content/liteRuntime.ts
 * 文件职责：将网页翻译、站点规则和视频双语字幕接入当前文档生命周期。
 * 主要内容：装配翻译快捷键、工具栏消息、路由变化、配置订阅和原文恢复。
 * 模块边界：复用既有全文和视频引擎，不处理供应商请求或配置持久化。
 */
import type {ContentScriptContext} from 'wxt/utils/content-script-context';
import {config, configReady, subscribeConfig} from '@/src/services/config/store';
import {ensureUiLanguageBundle} from '@/src/platform/i18n/uiLanguageBundles';
import {createSiteRuleMatcher} from '@/src/features/site-rules/domain';
import {cancelAllTranslations} from '@/src/services/translation/client';
import {resetPageTranslationContextCache} from '@/src/services/translation/context';
import {
    autoTranslateEnglishPage, createPageTranslationDisplayModeSync, invalidateFullPageTranslationSessionCache,
    isFullPageTranslationActive, resetFullPageTranslationRouteState, restoreOriginalContent,
} from '@/src/features/full-page-translation/public';
import {isSupportedVideoPage, mountVideoSubtitleTranslation} from '@/src/features/video-subtitle/public';
import {isRawXmlContentDocument} from '@/src/shared/dom/documentType';
import {createContentHotkeyRuntime} from './hotkeyRuntime';
import {createContentPageAvailabilityRuntime, createContentRouteChangeHandler} from './pageAvailability';
import {installContentPageLifecycle, waitForContentDocument} from './pageLifecycle';
import {applyCoreTranslationPreferences, createContentSiteAdaptationRuntime} from './siteAdaptationRuntime';
import {setMainWorldBridgesEnabled} from './mainWorldBridgeLifecycle';
import {handleFullPageCompletionQuery} from './fullPageCompletionQuery';
import {installPageStyles} from './pageStyles';

export async function startLiteContentApp(ctx: ContentScriptContext): Promise<void> {
    if (ctx.isInvalid || isRawXmlContentDocument(document)) return;
    const lifetime = new AbortController();
    let reconcile = () => {};
    let dispose = () => lifetime.abort();
    const lifecycle = installContentPageLifecycle(window, lifetime.signal, {
        suspend: () => reconcile(), resume: () => reconcile(), dispose: () => dispose(),
    }, ctx, document, true);
    await configReady;
    await ensureUiLanguageBundle(config.uiLanguage);
    if (ctx.isInvalid || lifetime.signal.aborted || !await waitForContentDocument(document, lifetime.signal)) return;

    const rules = createSiteRuleMatcher(config);
    const site = createContentSiteAdaptationRuntime(config.siteAdaptation, new URL(location.href));
    const siteDisabled = () => rules.isExtensionDisabled(location.href);
    const enabled = () => !ctx.isInvalid && !lifetime.signal.aborted && !lifecycle.isSuspended() && config.on && !siteDisabled();
    let removeStyles: (() => void) | undefined;
    let activation: AbortController | undefined;
    const activate = async () => {
        if (!enabled() || activation) return;
        activation = new AbortController();
        removeStyles = installPageStyles(ctx);
        createContentHotkeyRuntime(siteDisabled, {selectionAvailable: false}).installFloatingBallHotkey(activation.signal);
    };
    const restore = () => {
        activation?.abort();
        activation = undefined;
        restoreOriginalContent();
        cancelAllTranslations();
        removeStyles?.();
        removeStyles = undefined;
    };
    const page = createContentPageAvailabilityRuntime({
        isEnabled: enabled,
        isPageFeaturesActive: () => Boolean(activation),
        isVideoPage: () => isSupportedVideoPage() && !location.pathname.startsWith('/embed/'),
        shouldAutomaticallyTranslate: () => rules.shouldAutoTranslate(location.href),
        getPageIdentity: () => location.href,
        isFullPageTranslationActive,
        setMainWorldBridgesEnabled: on => setMainWorldBridgesEnabled(document, on),
        activatePageFeatures: activate,
        disposePageFeatures: restore,
        mountVideoSubtitle: mountVideoSubtitleTranslation,
        autoTranslate: autoTranslateEnglishPage,
    });
    reconcile = () => { void page.reconcile(); };
    let lastSiteDisabled = siteDisabled();
    const updateSiteDisabled = async (disabled: boolean) => {
        lastSiteDisabled = disabled;
        await page.reconcile();
    };
    document.addEventListener('fluentread-route-change', createContentRouteChangeHandler({
        getHref: () => location.href,
        routeChanged: href => site.routeChanged(new URL(href)),
        resetTranslationRoute: () => { resetPageTranslationContextCache(); resetFullPageTranslationRouteState(); },
        siteDisabled: href => rules.isExtensionDisabled(href),
        currentSiteDisabled: () => lastSiteDisabled,
        applySiteDisabledState: updateSiteDisabled,
        pageAvailability: page,
        reconcileFeatures: () => {},
    }), {signal: lifetime.signal});
    const messages = browser.runtime.onMessage;
    const onMessage = (message: unknown, sender: {id?: string}, respond: (value?: unknown) => void): boolean => {
        if (sender.id !== browser.runtime.id || !message || typeof message !== 'object') return false;
        const payload = message as Record<string, unknown>;
        if (payload.type === 'getFullPageTranslationState') {
            return handleFullPageCompletionQuery(payload, sender, ctx, {isSiteDisabled: siteDisabled, isPageSuspended: lifecycle.isSuspended}, respond);
        }
        if (payload.type === 'toggleLitePageTranslation' && enabled()) {
            if (isFullPageTranslationActive()) restoreOriginalContent();
            else autoTranslateEnglishPage();
            respond({status: 'success'});
            return true;
        }
        if (payload.type === 'translationCacheCleared') {
            invalidateFullPageTranslationSessionCache();
            respond({status: 'success'});
            return true;
        }
        return false;
    };
    messages.addListener(onMessage);
    applyCoreTranslationPreferences(config);
    const unsubscribe = subscribeConfig(createPageTranslationDisplayModeSync(config, next => {
        rules.update(next);
        lastSiteDisabled = siteDisabled();
        site.update(next.siteAdaptation, new URL(location.href));
        applyCoreTranslationPreferences(next);
        void ensureUiLanguageBundle(next.uiLanguage);
        reconcile();
    }));
    dispose = () => {
        if (lifetime.signal.aborted) return;
        lifetime.abort();
        unsubscribe();
        try { messages.removeListener(onMessage); } catch { /* 扩展重载后端口可能已经失效。 */ }
        setMainWorldBridgesEnabled(document, false);
        page.disposeVideoSubtitlePage();
        restore();
    };
    await page.reconcile();
}
