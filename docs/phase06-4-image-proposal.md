# Phase 06.4: excerpt-to-image proposal

Status: **implemented, awaiting Android review** (3 December 2026). Requirements: `project-plan.md` 3.8, Phase 06.4. Sections below describe the final behaviour.

## 1. Structure and rendering
| File | Role |
|---|---|
| `src/components/ReadingTools.astro` | One added icon-only button (new `image` icon, no visible text), with the accessible name and tooltip **Create image**; when disabled, the tooltip gives the length-limit message. Passes credited author names in a data attribute. `import()` on first use. |
| `src/lib/quote-image/templates.ts` | Four template definitions, three sizes, corner geometry, the domain constant. |
| `src/lib/quote-image/layout.ts` | Pure layout: wrapping, paragraphs, size fitting. Takes a measure function, so it is unit-testable. |
| `src/lib/quote-image/limit.ts` | The 1,000-character rule and its message. |
| `src/lib/quote-image/render.ts` | Draws one layout on a canvas. The only renderer. |
| `src/lib/quote-image/dialog.ts` | The dialog, export, download, share, cleanup. |

- Passage text is read back from the paragraphs already on the page, so a 100,000-character body is not sent twice.
- Preview **is** the full-size canvas scaled with CSS; export is `toBlob('image/jpeg', 0.92)` of that canvas.
- The blob is prepared after each redraw, so Share runs directly from the tap (browsers require this).
- Fonts are loaded with `document.fonts.load` for every face used; if one fails, no image is produced and a retry is offered.
- Wrapping uses `Intl.Segmenter` (words, then graphemes for over-long words and scripts without spaces). Right-to-left paragraphs set the canvas direction.

## 2. Templates
| Template | Background / ink | Rounded surround | Composition |
|---|---|---|---|
| Classic parchment | `#F3EAD6` / `#2B2118` | `#4A3B2A` | Serif, centred, thin inset rule, italic author under a short rule |
| Forest green | `#17382D` / `#F1EBDC` | `#D9D3C0` | Serif, flush left, short rule, letterspaced uppercase sans author |
| Minimal black | `#121312` / `#ECEAE3` | `#454744` | Serif, flush left, no rules, quiet sans author |
| Modern editorial | `#EEF0EE` / `#1F2A31`, band `#B9CAD2` | `#8499A3` | Sans passage, top-aligned under a blue-grey band, semibold author |

Rounded: inset 4.5% and radius 4% of the width. Padding scales with the width. Story keeps about 110px extra top and bottom for app overlays.

Template selectors in the dialog are four small thumbnails drawn by the same renderer with "Aa", as a radio group with visible names.

## 3. Dialog
Native `<dialog>`, as elsewhere in the app. Below 640px: full screen; title and Close, preview limited to about 45% of the height, then selectors (segmented radio groups, 44px targets), with Download and Share fixed at the bottom. Wider: preview left, controls right. Escape closes; focus returns to Create image; status messages are announced. Choices are not remembered between visits.

## 4. Length limit and fitting
- Images are available for passages of **1,000 characters or fewer** (code points; spaces, punctuation and each line break count; leading blank lines and trailing space do not). At 1,001 the button is disabled and the page says why.
- There is no passage selection, partial quotation or ellipsis.
- Text is first set at 64 to 32px with the approved margins, which is unchanged. Only when that does not fit are the margins narrowed and the size allowed down to 18px.
- Measured for 1,000 characters of prose: 30 to 32px square, 32 to 36px portrait, 36 to 40px story.
- A passage with very many short lines can still be too tall (60 lines fit no square or portrait image). The dialog says so and offers no file.

## 5. Verification
- Unit: the 1,000 / 1,001 boundary, wrapping, paragraphs, Unicode, authors, all combinations in bounds.
- Browser harness under the real CSP: all combinations at 1,000 characters, JPEG dimensions and match with the preview, refusal at 1,001, preview fully visible across screen shapes and text sizes, keyboard, themes, share and failure handling.
- Manual on Android: download, share sheet, TalkBack.

## 6. Decisions taken
Per-template watermark strength, optional watermark on by default, the mocked-up templates. Ownership of digitalcommonplace.com is **not confirmed**.

## 7. Limitations
- The bundled fonts may lack some scripts; those characters use the device's fonts.
- File sharing depends on the browser and needs HTTPS (localhost counts). Elsewhere only Download is offered.
- Some in-app browsers block downloads.
- Smaller text (down to 20px in verse) is harder to read on a phone.
- The file is named `quotation.jpg`, with no passage title or address.
