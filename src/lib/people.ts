/** Someone who uses the app, as far as a list needs to know them. */
export interface PersonInfo {
  uid: string;
  email: string | null;
  display_name: string | null;
  is_anonymous: boolean | null;
  auth_deleted?: boolean | null;
}

/** Without a name to show: guests have none, and a deleted account has lost its own. */
export const isGuest = (u: Pick<PersonInfo, 'display_name' | 'is_anonymous'>) => Boolean(u.is_anonymous) || !u.display_name;

/** The words that stand where the name would. */
export const nameless = (u: Pick<PersonInfo, 'is_anonymous' | 'auth_deleted'>) =>
  u.auth_deleted ? 'Deleted account' : u.is_anonymous === false ? 'No name' : 'Guest user';
