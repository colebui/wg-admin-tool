import type { Session } from '@/lib/session';
import { Avatar } from './Avatar';
import { Sensitive } from './Sensitive';

export interface PersonInfo {
  uid: string;
  email: string | null;
  display_name: string | null;
  is_anonymous: boolean | null;
}

/** What to call someone: guests have no name, and a deleted account has lost its own. */
export const isGuest = (u: PersonInfo) => Boolean(u.is_anonymous) || !u.display_name;

export function PersonAvatar({ user, session, size }: { user: PersonInfo; session: Session; size?: 'lg' }) {
  return <Avatar id={user.uid} name={session.mask(user.display_name, 'name')} size={size} anonymous={isGuest(user)} />;
}

export const PersonName = ({ user, session }: { user: PersonInfo; session: Session }) =>
  isGuest(user) ? <>Guest user</> : <Sensitive value={user.display_name} kind="name" privacy={session.privacy} />;

export const PersonContact = ({ user, session }: { user: PersonInfo; session: Session }) => (
  <Sensitive value={user.email ?? user.uid} kind={user.email ? 'email' : 'id'} privacy={session.privacy} />
);

/** Someone using the app, in a table cell: avatar, name, and email or uid. Masked in privacy mode. */
export function Person({ user, session }: { user: PersonInfo; session: Session }) {
  return (
    <span className="row">
      <PersonAvatar user={user} session={session} />
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block' }}><PersonName user={user} session={session} /></span>
        <span className="caption"><PersonContact user={user} session={session} /></span>
      </span>
    </span>
  );
}
