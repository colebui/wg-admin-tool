import 'server-only';
import { config } from './config';
import { getSetting } from './settings';

/**
 * Whether the login page may offer the demo personas. They need no password, so DEMO_LOGIN alone isn't
 * enough: the database must also have been filled by the demo seed. A console that holds real World
 * Guide data never offers them, even if DEMO_LOGIN is left on by mistake.
 */
export const demoSignInOpen = async () => config.demoLogin && Boolean(await getSetting('demo_data'));
