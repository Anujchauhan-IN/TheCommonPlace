/** The one length rule for images, shared by the reading page, the toolbar and the dialog. */
import { normalise } from './layout.ts';

export const IMAGE_LIMIT = 1000;
export const IMAGE_LIMIT_MESSAGE = 'Image generation is unavailable for excerpts longer than 1,000 characters.';

/** Characters (code points) of the passage as drawn: spaces, punctuation and line breaks each count once. */
export const imageLength = (body: string): number => [...normalise(body)].length;
export const imageAllowed = (body: string): boolean => imageLength(body) <= IMAGE_LIMIT;
