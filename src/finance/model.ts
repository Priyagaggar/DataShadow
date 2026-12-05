// Finance adapter for the Privacy Engine: record types, data classes, categorisation and operations.
import { Classifier, Level, type Operation } from '../privacy-engine/index.ts';

export interface Transaction {
  id: string;
  date: string;            // YYYY-MM-DD
  description: string;
  amount: number;          // positive
  type: 'income' | 'expense';
  category: string;
  updatedAt: number;
  deleted?: boolean;
  demo?: boolean;
  corrected?: boolean;     // the user chose this category; similar records follow it
}

export interface Category {
  id: string;
  name: string;
  keywords: string[];
  sensitivity: Level;
  custom?: boolean;
  updatedAt: number;
  deleted?: boolean;
}

const cat = (id: string, name: string, keywords: string, sensitivity: Level = Level.SENSITIVE): Category =>
  ({ id, name, keywords: keywords ? keywords.split('|') : [], sensitivity, updatedAt: 0 });

export const BUILTIN_CATEGORIES: Category[] = [
  cat('salary', 'Salary', 'salary|payroll|stipend'),
  cat('groceries', 'Groceries', 'grocery|groceries|supermarket|bigbasket|dmart|vegetable|milk'),
  cat('dining', 'Dining', 'restaurant|cafe|coffee|swiggy|zomato|pizza|dinner|lunch'),
  cat('transport', 'Transport', 'uber|ola|metro|fuel|petrol|diesel|bus|train|cab'),
  cat('housing', 'Housing', 'rent|maintenance'),
  cat('utilities', 'Utilities', 'electricity|water bill|internet|broadband|recharge|mobile bill|gas bill'),
  cat('entertainment', 'Entertainment', 'netflix|spotify|movie|cinema|game|prime video'),
  cat('shopping', 'Shopping', 'amazon|flipkart|myntra|clothes|shoes'),
  cat('education', 'Education', 'course|book|tuition|udemy'),
  cat('tobacco', 'Tobacco', 'cigarette|tobacco|gold flake|marlboro|vape|gutka|smoke'),
  cat('alcohol', 'Alcohol', 'alcohol|beer|wine|whisky|vodka|rum|liquor|brewery'),
  cat('medical', 'Medical', 'pharmacy|medicine|doctor|hospital|clinic|apollo|diagnostic|therapy', Level.HIGHLY_SENSITIVE),
  cat('other', 'Other', ''),
];

export const SENSITIVE_HABITS = ['tobacco', 'alcohol', 'medical'];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const matchesKeyword = (text: string, kw: string) => new RegExp(`\\b${escape(kw)}s?\\b`, 'i').test(text);

/** User categories are checked first, then the most sensitive built-ins, so a match fails towards privacy. */
export function categorize(description: string, categories: Category[]): string {
  const ordered = [...categories].filter(c => !c.deleted)
    .sort((a, b) => Number(!!b.custom) - Number(!!a.custom) || b.sensitivity - a.sensitivity);
  return ordered.find(c => c.keywords.some(k => matchesKeyword(description, k)))?.id ?? 'other';
}

export const isSensitiveCategory = (c: Category) => SENSITIVE_HABITS.includes(c.id) || (!!c.custom && c.sensitivity >= Level.SENSITIVE);

export function buildClassifier(categories: Category[]): Classifier<Transaction> {
  const c = new Classifier<Transaction>().define(
    { id: 'public-info', label: 'Public information', level: Level.PUBLIC, why: 'Not about you' },
    { id: 'account', label: 'Account credentials', level: Level.PERSONAL, why: 'Identifies your account' },
    { id: 'ciphertext', label: 'Encrypted vault', level: Level.PERSONAL, why: 'Unreadable without your key; size and timing are visible' },
    { id: 'noisy-stats', label: 'Noised statistics', level: Level.PERSONAL, why: 'Differentially private values' },
    { id: 'aggregate', label: 'Rounded spending totals', level: Level.SENSITIVE, why: 'Still describes your finances' },
    { id: 'income', label: 'Salary and income', level: Level.SENSITIVE, why: 'Reveals earnings' },
    { id: 'transaction', label: 'Individual transactions', level: Level.HIGHLY_SENSITIVE, why: 'Exact dates, merchants and amounts' },
    { id: 'description', label: 'Merchant descriptions', level: Level.HIGHLY_SENSITIVE, why: 'Can identify places and people' },
  );
  for (const cat of categories.filter(x => !x.deleted)) {
    const id = `category:${cat.id}`;
    c.define({ id, label: `${cat.name} spending`, level: cat.sensitivity, why: cat.id === 'medical' ? 'Health information' : 'Spending behaviour' });
    c.addRule({ classId: id, matches: t => t.category === cat.id });
  }
  c.addRule(
    { classId: 'transaction', matches: () => true },
    { classId: 'income', matches: t => t.type === 'income' },
    { classId: 'description', matches: t => t.description.trim().length > 0 },
  );
  return c;
}

const local = (id: string, label: string, inputs: string[]): Operation => ({ id, label, inputs, local: true });

export const OPERATIONS = {
  addTransaction: local('tx.write', 'Add or edit transactions', ['transaction', 'description']),
  totals: local('report.totals', 'Totals and monthly report', ['transaction', 'income']),
  recurring: local('report.recurring', 'Recurring purchase detection', ['transaction', 'description']),
  sensitive: local('report.sensitive', 'Sensitive spending detection', ['transaction', 'description']),
  budget: local('budget', 'Budgeting', ['transaction', 'income']),
  ask: local('assistant.local', 'Answer a basic question', ['transaction', 'income']),
  convert: local('convert', 'Currency conversion (your own rate)', ['public-info']),
  learn: local('education', 'General financial education', ['public-info']),
  prepare: local('insight.prepare', 'Prepare a privacy-preserving summary', ['transaction', 'description', 'income']),
  auth: {
    id: 'account.auth', label: 'Account sign-in and sign-out', inputs: ['account'], local: false,
    remote: { benefit: 'Authentication requires the server.', payloadClasses: ['account'], consent: 'none', offline: 'unavailable' },
  } as Operation,
  readStats: {
    id: 'stats.read', label: 'Read community averages', inputs: ['public-info'], local: false,
    remote: { benefit: 'Only the server has the group averages.', payloadClasses: ['public-info'], consent: 'none', offline: 'unavailable' },
  } as Operation,
  advice: {
    id: 'ai.advice', label: 'Server recommendations', inputs: ['transaction', 'income'], local: true,
    remote: { benefit: 'The server analyses an approved summary.', transform: 'Aggregate, round and pseudonymise into an insight packet', payloadClasses: ['aggregate'], consent: 'every-time', offline: 'queue' },
  } as Operation,
  backup: {
    id: 'backup.sync', label: 'Encrypted backup and sync', inputs: ['transaction', 'description', 'income'], local: false,
    remote: { benefit: 'Only a server can keep a copy for your other devices.', transform: 'AES-256-GCM encryption on this device', payloadClasses: ['ciphertext'], consent: 'standing', offline: 'queue' },
  } as Operation,
  stats: {
    id: 'stats.contribute', label: 'Community statistics (noised)', inputs: ['transaction'], local: false,
    remote: { benefit: 'Averages across users need a collector.', transform: 'Local differential privacy (Laplace noise)', payloadClasses: ['noisy-stats'], consent: 'every-time', offline: 'unavailable' },
  } as Operation,
};

export type ServerEngine = 'claude' | 'rules' | null;

/** What can honestly be said about the server, depending on what it is actually running. */
export const ENGINE_TEXT = {
  claude: {
    short: 'AI model (Claude)',
    benefit: 'An AI model (Claude) can reason about trade-offs beyond fixed local rules.',
    readers: 'The server and the AI provider (Anthropic) can read it while processing.',
  },
  rules: {
    short: 'fixed rules, no AI',
    benefit: 'The server applies fixed rules, with no AI model. The same rules can run on this device, so this demonstrates remote execution rather than adding analysis.',
    readers: 'The server can read it while processing. No AI provider receives it.',
  },
  unknown: {
    short: 'engine not yet known',
    benefit: 'The server analyses an approved summary. Which engine it runs has not been checked yet.',
    readers: 'The server, and an AI provider if one is configured, can read it while processing.',
  },
};
export const engineText = (e: ServerEngine) => ENGINE_TEXT[e ?? 'unknown'];

export const adviceOperation = (e: ServerEngine): Operation =>
  ({ ...OPERATIONS.advice, remote: { ...OPERATIONS.advice.remote!, benefit: engineText(e).benefit } });
