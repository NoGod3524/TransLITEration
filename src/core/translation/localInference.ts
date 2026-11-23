/**
 * @file src/core/translation/localInference.ts
 *
 * 文件职责：约束本地小模型的输入长度和异常输出。
 * 主要内容：在模型分句前分离术语、隐私、行内格式与文本槽标记，保留句间空白，并检查重复输出。
 * 模块边界：只处理文本，不加载模型、不修改宿主 DOM，也不把无效结果标记为成功。
 */
import {HUNYUAN_LANGUAGE_NAMES} from '@/src/core/config/localTranslation';

let sentenceSegmenter: Intl.Segmenter | undefined;

export function splitLocalTranslationText(text: string, maxLength = 480): string[] {
    // 至少容纳一个 UTF-16 代理对，否则退让边界会得到零长度并反复切同一段。
    if (!Number.isSafeInteger(maxLength) || maxLength < 2) throw new RangeError('LOCAL_TRANSLATION_INVALID_CHUNK_LENGTH');
    const result: string[] = [];
    sentenceSegmenter ??= new Intl.Segmenter(undefined, {granularity: 'sentence'});
    const segments = sentenceSegmenter.segment(text);
    for (const {segment} of segments) {
        let rest = segment;
        while (rest.length > maxLength) {
            const prefix = rest.slice(0, maxLength);
            const boundary = Math.max(prefix.lastIndexOf(' '), prefix.lastIndexOf('，') + 1, prefix.lastIndexOf(',') + 1);
            let end = boundary > maxLength / 2 ? boundary : maxLength;
            if (/[\uD800-\uDBFF]/u.test(rest[end - 1]!)) end--;
            result.push(rest.slice(0, end));
            rest = rest.slice(end);
        }
        result.push(rest);
    }
    return result;
}

/** 标记两侧的正文分别送入模型，编号、空白和分隔符按原顺序交还给现有恢复逻辑。 */
export function localInferenceChunks(text: string): {text: string; literal: boolean}[] {
    const marker = /(__FRTERM_[a-f0-9]{12}_x*\d+__|__FRCODE_[a-f0-9]{16}_\d+__|__FRP_[A-P]{24}_[A-Z0-9]+__|___FLUENTREAD_[a-zA-Z0-9_-]+?_\d+_(?:BEGIN|END)___|<\/?g[1-9]\d*\/?\s*>)/gu;
    return text.split(marker).flatMap((part, index) => {
        if (index % 2 === 1) return [{text: part, literal: true}];
        return splitLocalTranslationText(part).map(chunk => ({text: chunk, literal: !/\p{L}/u.test(chunk)}));
    });
}

export function hunyuanTranslationPrompt(text: string, source: string, target: string): string {
    const targetName = HUNYUAN_LANGUAGE_NAMES[target];
    if (!targetName) throw new Error('LOCAL_TRANSLATION_LANGUAGE_UNSUPPORTED');
    if (source.startsWith('zh') || target.startsWith('zh')) {
        return `将以下文本翻译成${targetName}，注意只需要输出翻译后的结果，不要额外解释：\n\n${text}`;
    }
    return `Translate the following segment into ${targetName}, without additional explanation.\n\n${text}`;
}

export function assertLocalTranslationOutput(text: string, source: string): void {
    if (!text.trim()) throw new Error('LOCAL_TRANSLATION_EMPTY');
    const repeated = /(.{1,32}?)\1{9,}/gu;
    for (const match of text.matchAll(repeated)) {
        if (match[0].trim().length >= 16 && !source.includes(match[0])) {
            throw new Error('LOCAL_TRANSLATION_REPETITION');
        }
    }
}
