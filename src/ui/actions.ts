export { useStore } from '../app/store.ts';
import { getState, saveTransactions, deleteTransactions } from '../app/store.ts';
import { demoTransactions } from '../finance/data.ts';
import { live } from '../finance/analytics.ts';

export const loadDemo = () => saveTransactions(demoTransactions(getState().categories), 'Loaded');
export const removeDemo = () => deleteTransactions(live(getState().transactions).filter(t => t.demo));
