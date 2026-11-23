# Quick start

Install TransLITEration, choose a target language, and read translations alongside the original webpage.

## Install

Extract `TransLITEration-0.0.42-edge.zip`. Open `edge://extensions`, enable Developer mode, select **Load unpacked**, and select the folder containing `manifest.json`.

<details>
<summary>Upstream FluentRead store releases and other platforms</summary>


<BrowserInstall en />

If the store is unavailable, follow [offline installation](/en/guide/offline-install). For phones and Safari, see [other devices and versions](/en/guide/mobile-safari). Separate guides cover [userscripts](/en/guide/userscript) and [Thunderbird](/en/guide/thunderbird). Refresh pages that were already open before installation.

</details>

## Pin the extension

In Chrome, click the puzzle-shaped **Extensions** button beside the address bar. Find **TransLITEration** and click its pin icon. Use the toolbar icon to open TransLITEration’s menu.

<details class="guide-details">
<summary>See where to pin the icon</summary>

<GuideVisual kind="pin" en />

Other browsers may place the pin control elsewhere in their extension menu.

</details>

## Translate a webpage

1. Open an article in another language, such as a news story or blog post.
2. Click TransLITEration. On first use, select an interface language and click **Confirm**.
3. Choose your **target language**. You can keep **Auto-detect** for the source and **Free translation services** as the provider.
4. Click **Translate**. Translations appear below the original paragraphs as you read.
5. To return to the original, open the menu and click **Restore**.

<GuideVisual kind="first-translation" en />

The **interface language** controls buttons and settings. The **target language** controls translations. Free translation works without an API key.

<span id="translate-selected-text"></span>

## Selection translation

Open the **Selection translation** card in the extension menu and turn it on. Select a word or sentence, then click the nearby TransLITEration icon. The card offers translation, dictionary lookup, and read-aloud controls. See [selection translation](/en/guide/deepseek-harness).

<span id="translate-a-paragraph"></span>

## Hover translation

Point at a paragraph and press **Control** to translate it. Press it again to restore the original. If nothing happens, open **Hover translation** in the menu and check that the default hover shortcut is enabled. See [hover translation](/en/guide/hover-translation).

<span id="troubleshooting"></span>

## Common problems

- Nothing changes: check that TransLITEration is enabled, then refresh a regular webpage. Browser settings and extension stores block translation.
- The provider is busy: try again later or [choose another provider](/en/config/translation-engines).
- You changed the language or provider: restore the original, then translate again.

For more help, see [questions and troubleshooting](/en/guide/faq).

## Related guides

- [Page and section translation](/en/guide/webpage-translation)
- [Appearance and reading aids](/en/config/appearance)
- [Images, documents, video, and other features](/en/guide/features)
