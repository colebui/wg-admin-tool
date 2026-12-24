import { pathToFileURL } from 'node:url';

/** Whether this file was started itself, rather than imported by the app or a test. Also in a folder with a space in its name. */
export const isMain = (url: string) => Boolean(process.argv[1]) && url === pathToFileURL(process.argv[1]!).href;
