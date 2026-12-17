// Server-safe theme constants (theme.ts is a client module).
export const THEME_KEY = 'partylayer:landing-theme';

/** Runs before the body is parsed, so a saved dark theme paints dark from the first frame. */
export const THEME_SCRIPT = `try{if(localStorage.getItem('${THEME_KEY}')==='dark')document.documentElement.setAttribute('data-lp-theme','dark')}catch(e){}`;
