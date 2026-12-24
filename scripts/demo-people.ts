// The made-up people of the demo dataset. The browser tests look for these names on every page in privacy
// mode (e2e/masking.spec.ts), so none of them may stand for anything else in the demo: no place, no event.

export const FIRST = ['Maya', 'Leo', 'Priya', 'Noah', 'Sofia', 'Ethan', 'Aisha', 'Lucas', 'Hana', 'Mateo', 'Zoe', 'Omar', 'Ivy', 'Kai', 'Elena', 'Ravi', 'Chloe', 'Diego', 'Nora', 'Felix', 'Amara', 'Theo', 'Yuki', 'Isla', 'Arjun', 'Mila', 'Jonah', 'Lena', 'Samir', 'Ada'];
export const LAST = ['Okafor', 'Lindqvist', 'Nakamura', 'Moreau', 'Haddad', 'Kowalski', 'Ferreira', 'Brennan', 'Castillo', 'Novak', 'Achebe', 'Larsen', 'Duarte', 'Sato', 'Whitfield', 'Mensah', 'Rossi', 'Iyer', 'Keller', 'Vance'];

/** Console admins, as SCIM would provision them. */
export const ADMINS = [
  { key: 'owner', name: ['Avery', 'Chen'], title: 'Head of Platform', source: 'demo', role: 'owner' },
  { key: 'editor', name: ['Jordan', 'Patel'], title: 'Support Lead', source: 'demo', role: 'editor' },
  { key: 'viewer', name: ['Sam', 'Rivera'], title: 'Finance Analyst', source: 'demo', role: 'viewer' },
  { key: 'a1', name: ['Morgan', 'Blake'], title: 'Security Engineer', source: 'scim', role: null },
  { key: 'a2', name: ['Riley', 'Nguyen'], title: 'Support Specialist', source: 'scim', role: null },
  { key: 'a3', name: ['Casey', 'Oduya'], title: 'Data Analyst', source: 'scim', role: null },
  { key: 'a4', name: ['Taylor', 'Brooks'], title: 'Contractor', source: 'scim', role: null, inactive: true },
  { key: 'a5', name: ['Quinn', 'Harper'], title: 'Marketing', source: 'scim', role: null },
] as const;
