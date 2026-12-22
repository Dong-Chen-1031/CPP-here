# Pictures and their scripts

When the look of the editor or the home page changes, run these in this order.
Each script says at its top how to run it.

| Pictures                                                                              | Script                                                        |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Home page's demos and READMEs: `frontend/src/assets/demo/<language>/`                 | `frontend/scripts/record-demo.mjs`                            |
| Chinese font of the demos: `frontend/src/assets/demo/fonts/`                          | `frontend/scripts/demo-fonts.py`                              |
| Links to the site: `frontend/public/og-image*.png`, and `image_landing*.png` here     | `frontend/scripts/og-image.mjs`                               |
| Extension stores: `extensions/media/screenshots/`                                     | `extensions/scripts/generate-screenshots.ts`                  |
| Blog: `browser-extension/` and `settings.png` in `frontend/src/assets/blog/`          | `frontend/scripts/blog-screenshots.mjs`                       |
| Extension's icons and banners: `extensions/media/icons/`, `extensions/media/banners/` | `extensions/scripts/generate-icons.ts`, `generate-banners.ts` |

Made by hand:

- `In-Browser-Clangd-Demo.mp4` in the blog's `in-browser-clangd/`
- `old-autocomplete.png` next to it, which shows the editor as it was before clangd
- The favicons in `frontend/public/`
