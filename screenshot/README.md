# Pictures and their scripts

When the look of the editor or the home page changes, run these in this order.
Each script says at its top how to run it, except for the icons and banners:
see [the extension's README](../extensions/README.md#development).

The site that they take pictures of needs `PUBLIC_SHARE=true`, or the share button
is missing.

| Pictures                                                                              | Script                                                        |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Home page's demos and READMEs: `frontend/src/assets/demo/<language>/`                 | `frontend/scripts/record-demo.mjs`                            |
| Chinese font of the demos: `frontend/src/assets/demo/fonts/`                          | `frontend/scripts/demo-fonts.py`                              |
| Links to the site: `frontend/public/og-image*.png`, and `image_landing*.png` here     | `frontend/scripts/og-image.mjs`                               |
| Extension stores: `extensions/media/screenshots/`                                     | `extensions/scripts/generate-screenshots.ts`                  |
| Blog: `browser-extension/` and `settings.png` in `frontend/src/assets/blog/`          | `frontend/scripts/blog-screenshots.mjs`                       |
| Blog: `In-Browser-Clangd-Demo.mp4` in `in-browser-clangd/`                            | `frontend/scripts/blog-video.mjs`                             |
| Extension's icons and banners: `extensions/media/icons/`, `extensions/media/banners/` | `extensions/scripts/generate-icons.ts`, `generate-banners.ts` |

Made by hand:

- `old-autocomplete.png` in the blog's `in-browser-clangd/`, which shows the editor as it was before clangd
- The favicons in `frontend/public/`
