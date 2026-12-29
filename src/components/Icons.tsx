// SF Symbols-style line icons (1.8px stroke, round caps), drawn on a 24px grid.
import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement>;
const base = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

/** World Guide's mark, the same shape as the app icon: a map pin with a sound wave cut out of it. */
export const BrandMark = (p: P) => (
  <svg viewBox="97 92 830 830" fill="currentColor" fillRule="evenodd" aria-hidden {...p}>
    <path d="M298.88 592.5A268 268 0 1 1 725.12 592.5L538 832Q512 872 486 832ZM342 392A22 22 0 0 1 386 392V468A22 22 0 0 1 342 468ZM416 334A22 22 0 0 1 460 334V526A22 22 0 0 1 416 526ZM490 287A22 22 0 0 1 534 287V573A22 22 0 0 1 490 573ZM564 352A22 22 0 0 1 608 352V508A22 22 0 0 1 564 508ZM638 392A22 22 0 0 1 682 392V468A22 22 0 0 1 638 468Z" />
  </svg>
);
export const IconChart = (p: P) => (<svg {...base} {...p}><path d="M4 20h16" /><rect x="5.5" y="11" width="3" height="6" rx="1" /><rect x="10.5" y="6" width="3" height="11" rx="1" /><rect x="15.5" y="9" width="3" height="8" rx="1" /></svg>);
export const IconUsers = (p: P) => (<svg {...base} {...p}><circle cx="9" cy="8.5" r="3.5" /><path d="M2.8 19.5c.9-3.3 3.3-5 6.2-5s5.3 1.7 6.2 5" /><path d="M16 5.2a3.3 3.3 0 0 1 0 6.6M17.6 14.8c1.8.6 3 2.2 3.6 4.7" /></svg>);
export const IconShield = (p: P) => (<svg {...base} {...p}><path d="M12 3 5 5.8v5.6c0 4.3 2.9 8 7 9.6 4.1-1.6 7-5.3 7-9.6V5.8L12 3Z" /><path d="m9 12 2.2 2.2L15.5 10" /></svg>);
export const IconList = (p: P) => (<svg {...base} {...p}><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" fill="currentColor" stroke="none" /><circle cx="4.5" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="4.5" cy="18" r="1" fill="currentColor" stroke="none" /></svg>);
export const IconGear = (p: P) => (<svg {...base} {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></svg>);
export const IconEyeSlash = (p: P) => (<svg {...base} {...p}><path d="M3 3l18 18" /><path d="M10.6 5.1A9.7 9.7 0 0 1 12 5c5 0 8.5 4.5 9.5 7-.4 1-1.2 2.4-2.4 3.7M6.6 6.6C4.6 8 3.2 10.1 2.5 12c1 2.5 4.5 7 9.5 7 1.9 0 3.6-.6 5-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>);
export const IconEye = (p: P) => (<svg {...base} {...p}><path d="M2.5 12C3.5 9.5 7 5 12 5s8.5 4.5 9.5 7c-1 2.5-4.5 7-9.5 7s-8.5-4.5-9.5-7Z" /><circle cx="12" cy="12" r="3" /></svg>);
export const IconSearch = (p: P) => (<svg {...base} {...p}><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg>);
export const IconChevron = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="m9 5 7 7-7 7" /></svg>);
export const IconBack = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="m15 5-7 7 7 7" /></svg>);
export const IconArrowUp = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="M12 19V5M6 11l6-6 6 6" /></svg>);
export const IconArrowDown = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="M12 5v14M6 13l6 6 6-6" /></svg>);
export const IconLock = (p: P) => (<svg {...base} {...p}><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></svg>);
export const IconKey = (p: P) => (<svg {...base} {...p}><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.5M17 6l2.5 2.5M14.5 8.5 16.5 10.5" /></svg>);
export const IconRefresh = (p: P) => (<svg {...base} {...p}><path d="M20 11a8 8 0 0 0-14.7-4.4L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14.7 4.4l1.3-1.9M20 20v-4.5h-4.5" /></svg>);
export const IconCheck = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>);
export const IconCheckSeal = (p: P) => (<svg {...base} {...p}><path d="M12 2.8 14.3 4.5l2.8-.2.9 2.7 2.4 1.5-.9 2.7.9 2.7-2.4 1.5-.9 2.7-2.8-.2L12 21.2 9.7 19.5l-2.8.2-.9-2.7-2.4-1.5.9-2.7-.9-2.7L6 8.6l.9-2.7 2.8.2L12 2.8Z" /><path d="m8.8 12.2 2.2 2.2 4.2-4.4" /></svg>);
export const IconWarning = (p: P) => (<svg {...base} {...p}><path d="M10.3 4.3 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z" /><path d="M12 9.5v4M12 17h.01" /></svg>);
export const IconInfo = (p: P) => (<svg {...base} {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.5h.01" /></svg>);
export const IconLogout = (p: P) => (<svg {...base} {...p}><path d="M14 4h3.5A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5H14" /><path d="M10 16.5 5.5 12 10 7.5M5.5 12H15" /></svg>);
export const IconDownload = (p: P) => (<svg {...base} {...p}><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" /></svg>);
export const IconSparkles = (p: P) => (<svg {...base} {...p}><path d="M10 3.5 11.6 8.4 16.5 10l-4.9 1.6L10 16.5l-1.6-4.9L3.5 10l4.9-1.6L10 3.5ZM18 14l.8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8L18 14Z" /></svg>);
export const IconPulse = (p: P) => (<svg {...base} {...p}><path d="M3 12h4l2.5-6 4 13 3-9 1.5 2H21" /></svg>);
export const IconPlus = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="M12 5v14M5 12h14" /></svg>);
export const IconPerson = (p: P) => (<svg {...base} {...p}><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5c1.2-4 4-6 7.5-6s6.3 2 7.5 6" /></svg>);
export const IconLink = (p: P) => (<svg {...base} {...p}><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></svg>);
export const IconCompass = (p: P) => (<svg {...base} {...p}><circle cx="12" cy="12" r="9" /><path d="m15.9 8.1-2.2 5.6-5.6 2.2 2.2-5.6 5.6-2.2Z" /></svg>);
export const IconFlame = (p: P) => (<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden {...p}><path d="M12.7 1.8c.5 3.9 6.3 6 6.3 12.2a7 7 0 0 1-14 0c0-2.8 1.3-4.9 2.9-6.5.2 1.8.9 3 2.1 3.6.2-3.9.7-6.5 2.7-9.3Z" /></svg>);
export const IconCalendar = (p: P) => (<svg {...base} {...p}><rect x="3.5" y="5" width="17" height="15.5" rx="3.5" /><path d="M3.5 10h17M8 2.8V6.5M16 2.8V6.5" /></svg>);
export const IconBell = (p: P) => (<svg {...base} {...p}><path d="M6 10a6 6 0 0 1 12 0c0 4.5 1.8 5.8 1.8 7H4.2C4.2 15.8 6 14.5 6 10ZM9.8 20.2a2.4 2.4 0 0 0 4.4 0" /></svg>);
export const IconPlug = (p: P) => (<svg {...base} {...p}><path d="M9 3v5M15 3v5M6 8h12v3.5a6 6 0 0 1-12 0V8ZM12 17.5V21" /></svg>);
export const IconDatabase = (p: P) => (<svg {...base} {...p}><ellipse cx="12" cy="5.8" rx="7.5" ry="2.8" /><path d="M4.5 5.8v12.4c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V5.8M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" /></svg>);
export const IconMap = (p: P) => (<svg {...base} {...p}><path d="m9 4.5-5.5 2v13l5.5-2 6 2 5.5-2v-13l-5.5 2-6-2ZM9 4.5v13M15 6.5v13" /></svg>);
export const IconBook = (p: P) => (<svg {...base} {...p}><path d="M12 6.5C10.5 5 8 4.5 3.5 4.5v13.5c4.5 0 7 .5 8.5 2 1.5-1.5 4-2 8.5-2V4.5c-4.5 0-7 .5-8.5 2ZM12 6.5V20" /></svg>);
export const IconServer = (p: P) => (<svg {...base} {...p}><rect x="3.5" y="4" width="17" height="7" rx="2.5" /><rect x="3.5" y="13" width="17" height="7" rx="2.5" /><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6" /></svg>);
export const IconBolt = (p: P) => (<svg {...base} {...p}><path d="M13.5 2.8 5 13.5h6l-.5 7.7L19 10.5h-6l.5-7.7Z" /></svg>);
export const IconWave = (p: P) => (<svg {...base} strokeWidth={2.2} {...p}><path d="M4 10.5v3M8 7.5v9M12 4.5v15M16 7.5v9M20 10.5v3" /></svg>);
export const IconClock = (p: P) => (<svg {...base} {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5.3l3.3 2" /></svg>);
export const IconPin = (p: P) => (<svg {...base} {...p}><path d="M12 21.5s7-6.3 7-11.7a7 7 0 1 0-14 0c0 5.4 7 11.7 7 11.7Z" /><circle cx="12" cy="9.8" r="2.5" /></svg>);
export const IconExternal = (p: P) => (<svg {...base} strokeWidth={2} {...p}><path d="M8 5H6.5A2.5 2.5 0 0 0 4 7.5v10A2.5 2.5 0 0 0 6.5 20h10a2.5 2.5 0 0 0 2.5-2.5V16M13 4h7v7M20 4l-9 9" /></svg>);
export const IconTable = (p: P) => (<svg {...base} {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M3.5 10h17M9.5 10v9.5" /></svg>);
export const IconPencil = (p: P) => (<svg {...base} {...p}><path d="m4.5 19.5 1-4.3L16.3 4.4a2 2 0 0 1 2.9 0l.4.4a2 2 0 0 1 0 2.9L8.8 18.5l-4.3 1ZM14.5 6.2l3.3 3.3" /></svg>);
export const IconStack = (p: P) => (<svg {...base} {...p}><path d="M12 3.8 3.8 8 12 12.2 20.2 8 12 3.8ZM3.8 12 12 16.2l8.2-4.2M3.8 16 12 20.2l8.2-4.2" /></svg>);
export const IconCoin = (p: P) => (<svg {...base} {...p}><circle cx="12" cy="12" r="9" /><path d="M14.8 9.4a3.8 3.8 0 1 0 0 5.2M12 6.2v11.6" /></svg>);
export const IconFunnel = (p: P) => (<svg {...base} {...p}><path d="M4 5h16l-6.2 7.4v6.1l-3.6 1.8v-7.9L4 5Z" /></svg>);
export const IconHeart = (p: P) => (<svg {...base} {...p}><path d="M12 20s-7.8-4.6-7.8-10.3A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 7.8 2.7C19.8 15.4 12 20 12 20Z" /></svg>);
export const IconSun = (p: P) => (<svg {...base} {...p}><circle cx="12" cy="12" r="4" /><path d="M12 3v1.8M12 19.2V21M3 12h1.8M19.2 12H21M5.6 5.6l1.3 1.3M17.1 17.1l1.3 1.3M18.4 5.6l-1.3 1.3M6.9 17.1l-1.3 1.3" /></svg>);
export const IconGauge = (p: P) => (<svg {...base} {...p}><path d="M5.6 18.4a9 9 0 1 1 12.8 0" /><path d="m12 12 3.6-4.4" /><circle cx="12" cy="12" r="1.3" /></svg>);
export const IconMicrosoft = (p: P) => (
  <svg viewBox="0 0 24 24" aria-hidden {...p}>
    <rect x="2" y="2" width="9.5" height="9.5" fill="#f25022" />
    <rect x="12.5" y="2" width="9.5" height="9.5" fill="#7fba00" />
    <rect x="2" y="12.5" width="9.5" height="9.5" fill="#00a4ef" />
    <rect x="12.5" y="12.5" width="9.5" height="9.5" fill="#ffb900" />
  </svg>
);
