/**
 * @file src/providers/translation/liteRegistry.ts
 * 文件职责：登记浏览器精简版的两种翻译服务。
 * 主要内容：自带 API 复用非流式 HTTP 执行器，离线模型只接收单条文本。
 * 模块边界：协议、超时与取消仍由既有翻译适配器和队列处理。
 */
import {services} from '@/src/core/config/catalog';
import {standaloneOpenAIExecution} from './ai-sdk/openai-http';
import {translateOpenAICompatible} from './ai-sdk/openai-transport';
import localTranslation from './local-translation';
import type {TranslationProviderRegistry, TranslationProviderResult} from '@/src/services/translation/types';

export const translationProviderRegistry: TranslationProviderRegistry<TranslationProviderResult> = {
    [services.openai]: request => translateOpenAICompatible(request, standaloneOpenAIExecution),
    [services.localTranslation]: request => {
        if (typeof request.origin !== 'string') return Promise.reject(new TypeError('本地翻译仅支持单条文本请求'));
        return localTranslation({...request, origin: request.origin});
    },
};
