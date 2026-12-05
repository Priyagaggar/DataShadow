// A second domain on the same Privacy Engine, to show it is not tied to finance.
// It imports nothing from the finance app. It has no server endpoint: it decides and transforms only.
import { Classifier, Level, coarsen, decide, DEFAULT_POLICY, type Operation, type Policy } from '../privacy-engine/index.ts';

export interface Visit { name: string; age: number; diagnosis: string; notes: string }

export const healthClassifier = () => new Classifier<Visit>()
  .define(
    { id: 'identity', label: 'Patient name', level: Level.HIGHLY_SENSITIVE, why: 'Identifies the person' },
    { id: 'diagnosis', label: 'Diagnosis', level: Level.HIGHLY_SENSITIVE, why: 'Health information' },
    { id: 'notes', label: 'Doctor notes', level: Level.HIGHLY_SENSITIVE, why: 'Free text may contain anything' },
    { id: 'age', label: 'Exact age', level: Level.PERSONAL, why: 'Helps identify a person' },
    { id: 'age-band', label: 'Age band and symptom group', level: Level.SENSITIVE, why: 'Coarse health data' },
  )
  .addRule(
    { classId: 'identity', matches: v => !!v.name },
    { classId: 'diagnosis', matches: v => !!v.diagnosis },
    { classId: 'notes', matches: v => !!v.notes },
    { classId: 'age', matches: v => v.age > 0 },
  );

export const CARE_ADVICE: Operation = {
  id: 'health.advice', label: 'General care advice', inputs: ['identity', 'age', 'diagnosis', 'notes'], local: false,
  remote: { benefit: 'Needs medical guidance held on a server.', transform: 'Drop name and notes; generalise age and diagnosis', payloadClasses: ['age-band'], consent: 'every-time', offline: 'queue' },
};

const GROUPS: [RegExp, string][] = [[/diabet|sugar/i, 'metabolic'], [/asthma|bronch|cough/i, 'respiratory'], [/hypertension|blood pressure|heart/i, 'cardiovascular']];

export function transformVisit(v: Visit) {
  const low = Math.max(0, coarsen(v.age - 5, 10));
  return { ageBand: `${low}-${low + 9}`, symptomGroup: GROUPS.find(([re]) => re.test(v.diagnosis))?.[1] ?? 'other' };
}

export const decideCare = (online: boolean, policy: Policy = DEFAULT_POLICY) => decide(CARE_ADVICE, healthClassifier(), policy, { online, wantRemote: true });
