/**
* The author every note gets when no display name has been set (v1 has no sign-in).
* A plain module, with no store or browser code, so the report builders and the worker can
* import it without pulling in the notes store.
*/
export const DEFAULT_AUTHOR = 'You';
