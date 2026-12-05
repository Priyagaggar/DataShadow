// Small line icons. Decorative: the text beside each one carries the meaning.
const PATHS = {
  dashboard: 'M4 13h6V4H4zM14 20h6v-9h-6zM14 7h6V4h-6zM4 20h6v-3H4z',
  transactions: 'M7 7h13l-3-3M17 17H4l3 3',
  analytics: 'M4 20h16M7 16v-5M12 16V5M17 16v-8',
  assistant: 'M5 5h14v11H10l-5 4zM9 10h6',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  balance: 'M4 7h14a2 2 0 012 2v9H6a2 2 0 01-2-2zM4 7l11-3v3M16 13h1',
  income: 'M12 19V5M6 11l6-6 6 6',
  expense: 'M12 5v14M6 13l6 6 6-6',
  savings: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM9 12l2 2 4-4',
};
export type IconName = keyof typeof PATHS;

export const Icon = ({ name, className = 'h-4 w-4' }: { name: IconName; className?: string }) => (
  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}><path d={PATHS[name]} /></svg>
);
