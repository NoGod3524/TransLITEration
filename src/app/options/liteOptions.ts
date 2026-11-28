/**
 * @file src/app/options/liteOptions.ts
 * 文件职责：提供网页和字幕共用的翻译服务设置以及本地模型管理。
 * 主要内容：校验用户自选地址和语种，通过现有配置事务保存，并在模型下载时显示进度。
 * 模块边界：不直接调用供应商、不自行下载文件，凭据复用现有扩展配置存储。
 */
import browser from 'webextension-polyfill';
import {customModelString, englishTargetLanguageLabels, multilingualTargetLanguageLabels, resolveConfiguredModel, services} from '@/src/core/config/catalog';
import {getServiceApiKeys} from '@/src/core/config/apiKeys';
import {getApiKeyRequirementKey} from '@/src/core/config/validation';
import {DEFAULT_LOCAL_TRANSLATION_MODEL, LOCAL_TRANSLATION_DOWNLOAD_STATE_KEY, LOCAL_TRANSLATION_MODELS, normalizeLocalTranslationDownloadSnapshot} from '@/src/core/config/localTranslation';
import {supportsHunyuanTranslation} from '@/src/platform/browser/localTranslationSupport';
import {normalizeCustomEndpoint} from '@/src/providers/translation/ai-sdk/endpoints';
import {config, configReady, requestConfigPatch} from '@/src/services/config/store';

export async function mountLiteOptions(root: HTMLElement): Promise<void> {
    const form = root.querySelector<HTMLFormElement>('form')!;
    const field = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
    const zh = navigator.language.startsWith('zh');
    const label = (chinese: string, english: string) => zh ? chinese : english;
    if (!zh) {
        document.documentElement.lang = 'en';
        root.querySelectorAll<HTMLElement>('[data-en]').forEach(node => { node.textContent = node.dataset.en!; });
    }
    const provider = field<HTMLSelectElement>('#provider');
    const source = field<HTMLSelectElement>('#source');
    const target = field<HTMLSelectElement>('#target');
    const video = field<HTMLInputElement>('#video');
    const local = field<HTMLSelectElement>('#local-model');
    const endpoint = field<HTMLInputElement>('#endpoint');
    const apiModel = field<HTMLInputElement>('#api-model');
    const apiKey = field<HTMLInputElement>('#api-key');
    const save = field<HTMLButtonElement>('#save');
    const download = field<HTMLButtonElement>('#download');
    const pause = field<HTMLButtonElement>('#pause');
    const remove = field<HTMLButtonElement>('#remove');
    const state = field<HTMLElement>('#model-state');
    const modelSource = field<HTMLAnchorElement>('#model-source');
    const result = field<HTMLElement>('#result');
    const send = (message: Record<string, unknown>) => browser.runtime.sendMessage(message);
    const sendConfigMessage = browser.runtime.sendMessage.bind(browser.runtime);
    const fail = () => { result.textContent = label('操作失败，请重试。', 'The operation failed. Please try again.'); };
    let snapshot = normalizeLocalTranslationDownloadSnapshot(undefined);
    let inFlight = false;
    const renderModel = () => {
        const repository = LOCAL_TRANSLATION_MODELS.find(model => model.value === local.value)?.repositories[0];
        modelSource.hidden = !repository;
        if (repository) modelSource.href = `https://huggingface.co/${repository}`;
        const task = snapshot?.tasks.find(item => item.model === local.value);
        const phase = task?.phase ?? 'idle';
        const busy = phase === 'downloading' || phase === 'queued' || phase === 'verifying';
        const phaseText = {
            idle: label('未下载', 'Not downloaded'), queued: label('正在排队', 'Queued'),
            downloading: label('正在下载', 'Downloading'), verifying: label('正在校验', 'Verifying'),
            paused: label('已暂停', 'Paused'), ready: label('可以离线使用', 'Ready for offline use'),
            error: label('下载失败，可重试', 'Download failed. Retry available'), removing: label('正在删除', 'Deleting'),
        };
        const percent = task?.totalBytes ? Math.min(100, Math.round(task.downloadedBytes / task.totalBytes * 100)) : 0;
        state.textContent = phaseText[phase] + (busy || phase === 'paused' ? ` · ${percent}%` : '');
        download.disabled = inFlight || busy || phase === 'ready' || phase === 'removing';
        pause.disabled = !busy;
        remove.disabled = inFlight || busy || phase === 'idle' || phase === 'removing';
    };
    const refresh = async () => {
        const stored = await browser.storage.local.get(LOCAL_TRANSLATION_DOWNLOAD_STATE_KEY);
        snapshot = normalizeLocalTranslationDownloadSnapshot(stored[LOCAL_TRANSLATION_DOWNLOAD_STATE_KEY]) ?? snapshot;
        renderModel();
    };
    const operate = async (type: string) => {
        const model = local.value;
        const pending = type !== 'fluentReadPauseLocalTranslationModel';
        if (pending) inFlight = true;
        renderModel();
        try {
            const reply = await send({type, model}) as {success?: boolean} | undefined;
            if (!reply?.success) fail();
            await refresh();
        } catch { fail(); }
        finally { if (pending) inFlight = false; renderModel(); }
    };
    try { await configReady; } catch { fail(); return; }
    const languages = Object.entries(zh ? multilingualTargetLanguageLabels : englishTargetLanguageLabels).filter(([code]) => code !== 'auto');
    source.add(new Option(label('自动检测', 'Auto detect'), 'auto'));
    for (const [code, name] of languages) {
        source.add(new Option(name, code));
        target.add(new Option(name, code));
    }
    if (config.from && !Array.from(source.options).some(option => option.value === config.from)) {
        source.add(new Option(config.from, config.from));
    }
    if (config.to && !Array.from(target.options).some(option => option.value === config.to)) {
        target.add(new Option(config.to, config.to));
    }
    source.value = config.from;
    target.value = config.to;
    if (!source.value) source.value = 'auto';
    if (!target.value) target.value = languages[0][0];
    for (const model of LOCAL_TRANSLATION_MODELS) {
        if (model.legacy && config.model[services.localTranslation] !== model.value) continue;
        const option = new Option(`${model.label} · ${model.downloadSizeMb} MB`, model.value);
        option.disabled = model.engine === 'hunyuan' && !supportsHunyuanTranslation();
        local.add(option);
    }
    local.value = config.model[services.localTranslation] || DEFAULT_LOCAL_TRANSLATION_MODEL;
    if (!local.value || local.selectedOptions[0]?.disabled) local.value = DEFAULT_LOCAL_TRANSLATION_MODEL;
    provider.value = config.service === services.openai ? services.openai : services.localTranslation;
    video.checked = config.videoTranslationEnabled;
    endpoint.value = config.proxy[services.openai] || (config.service === services.openai ? 'https://api.openai.com/v1' : '');
    apiModel.value = config.customModel[services.openai] || (config.service === services.openai
        ? resolveConfiguredModel(config.model[services.openai], config.customModel[services.openai]) : '');
    apiKey.value = getServiceApiKeys(config, services.openai)[0] || '';
    const renderProvider = () => {
        field('#api-settings').hidden = provider.value !== services.openai;
        field('#local-settings').hidden = provider.value !== services.localTranslation;
    };
    provider.onchange = renderProvider;
    local.onchange = renderModel;
    download.onclick = () => { void operate('fluentReadPrepareLocalTranslationModel'); };
    pause.onclick = () => { void operate('fluentReadPauseLocalTranslationModel'); };
    remove.onclick = () => {
        if (window.confirm(label('删除所选本地模型？', 'Delete the selected local model?'))) void operate('fluentReadRemoveLocalTranslationModel');
    };
    const storageChanged: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
        if (area === 'local' && changes[LOCAL_TRANSLATION_DOWNLOAD_STATE_KEY]) void refresh().catch(fail);
    };
    browser.storage.onChanged.addListener(storageChanged);
    window.addEventListener('pagehide', () => browser.storage.onChanged.removeListener(storageChanged), {once: true});
    await refresh().catch(fail);
    // 首次打开设置时从实际缓存复核模型状态，处理从旧版恢复或缓存被清理的情况。
    void send({type: 'fluentReadGetLocalTranslationModelState'}).then(refresh).catch(fail);
    renderProvider();
    form.querySelectorAll('fieldset').forEach(node => { node.disabled = false; });
    save.disabled = false;
    form.onsubmit = async event => {
        event.preventDefault();
        save.disabled = true;
        result.textContent = '';
        try {
            const apiSelected = provider.value === services.openai;
            const patch = {
                service: provider.value, from: source.value, to: target.value, videoTranslationEnabled: video.checked,
                videoService: '', model: {...config.model, [services.localTranslation]: local.value},
            };
            if (!apiSelected) {
                await requestConfigPatch(patch, sendConfigMessage);
            } else {
                let url: URL;
                const id = apiModel.value.trim();
                try { url = new URL(endpoint.value.trim()); }
                catch { result.textContent = label('请输入接口地址。', 'Enter the API URL.'); return; }
                if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !id) {
                    result.textContent = label('请填写有效的 HTTP(S) 地址和模型名称。', 'Enter a valid HTTP(S) URL and model ID.');
                    return;
                }
                const apiPatch = {
                    ...patch, proxy: {...config.proxy, [services.openai]: normalizeCustomEndpoint(url.href, 'API URL')},
                    model: {...patch.model, [services.openai]: customModelString},
                    customModel: {...config.customModel, [services.openai]: id},
                    apiKeys: {...config.apiKeys, [services.openai]: apiKey.value.trim()
                        ? [apiKey.value.trim(), ...getServiceApiKeys(config, services.openai).slice(1)] : []},
                };
                const requirement = getApiKeyRequirementKey(services.openai, {...config, ...apiPatch});
                await requestConfigPatch({...apiPatch, requireApiKey: {...config.requireApiKey, [requirement]: Boolean(apiKey.value.trim())}}, sendConfigMessage);
            }
            result.textContent = label('已保存。', 'Saved.');
        } catch { fail(); }
        finally { save.disabled = false; }
    };
}
