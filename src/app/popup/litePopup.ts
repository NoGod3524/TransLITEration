/**
 * @file src/app/popup/litePopup.ts
 * 文件职责：在工具栏查询和切换当前网页翻译。
 * 主要内容：仅向选中标签页的顶层发送命令，明确反馈不支持的页面。
 * 模块边界：复用内容脚本的状态和恢复机制，不持有用户设置和 API 凭据。
 */
import browser from 'webextension-polyfill';

export async function mountLitePopup(root: HTMLElement): Promise<void> {
    const toggle = root.querySelector<HTMLButtonElement>('#translate')!;
    const settings = root.querySelector<HTMLButtonElement>('#settings')!;
    const status = root.querySelector<HTMLElement>('#status')!;
    const zh = navigator.language.startsWith('zh');
    settings.textContent = zh ? '设置' : 'Settings';
    settings.onclick = () => { void browser.runtime.openOptionsPage(); };
    const unavailable = () => { status.textContent = zh ? '此页面无法翻译。' : 'This page cannot be translated.'; };
    try {
        const [tab] = await browser.tabs.query({active: true, currentWindow: true});
        const tabId = tab?.id;
        if (tabId === undefined) { unavailable(); return; }
        const send = (type: string) => browser.tabs.sendMessage(tabId, {type}, {frameId: 0});
        const state = await send('getFullPageTranslationState') as {isTranslated?: boolean; isSiteDisabled?: boolean} | undefined;
        if (typeof state?.isTranslated !== 'boolean' || state.isSiteDisabled) { unavailable(); return; }
        toggle.textContent = state.isTranslated ? (zh ? '恢复原文' : 'Restore original') : (zh ? '翻译网页' : 'Translate page');
        toggle.disabled = false;
        toggle.onclick = async () => {
            toggle.disabled = true;
            try {
                const response = await send('toggleLitePageTranslation') as {status?: string} | undefined;
                if (response?.status === 'success') window.close();
                else unavailable();
            } catch { unavailable(); }
            finally { toggle.disabled = false; }
        };
    } catch { unavailable(); }
}
