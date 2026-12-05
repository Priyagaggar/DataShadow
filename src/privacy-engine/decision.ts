// Privacy Decision Engine: answers seven questions before anything runs or leaves the device.
import { Classifier, LEVEL_NAMES, Level } from './classification.ts';

export interface Operation {
  id: string;
  label: string;
  inputs: string[];                 // data class ids the operation reads
  local: boolean;                   // can the device do it?
  remote?: {
    benefit: string;                // why a server is genuinely useful
    transform?: string;             // transformation applied before sending
    payloadClasses: string[];       // classes still present AFTER transformation
    consent: 'every-time' | 'standing' | 'none';
    offline: 'queue' | 'unavailable';
  };
}

export interface Policy {
  allowRemote: boolean;
  /** Highest level that may ever appear in a transmitted payload. */
  maxRemoteLevel: Level;
  /** Data class ids the user has forbidden from leaving the device. */
  blockedClasses: string[];
  /** Operation ids with a standing (revocable) consent. */
  standingConsents: string[];
}

export const DEFAULT_POLICY: Policy = {
  allowRemote: true,
  maxRemoteLevel: Level.SENSITIVE,
  blockedClasses: [],
  standingConsents: [],
};

export type Target = 'local' | 'remote' | 'queue' | 'blocked';

export interface Decision {
  operationId: string;
  target: Target;
  needsApproval: boolean;
  inputLevel: Level;
  payloadLevel: Level;
  trace: { question: string; answer: string }[];
  reason: string;
}

export interface Context { online: boolean; wantRemote?: boolean }

export function decide<T>(op: Operation, classifier: Classifier<T>, policy: Policy, ctx: Context): Decision {
  const inputLevel = classifier.maxLevel(op.inputs);
  const remote = op.remote;
  const payloadLevel = remote ? classifier.maxLevel(remote.payloadClasses) : Level.PUBLIC;
  // Local first: remote is considered only if the device cannot do it, or the caller asked for the server's benefit.
  const useRemote = !!remote && (!op.local || !!ctx.wantRemote);
  const blocked = remote?.payloadClasses.filter(c => policy.blockedClasses.includes(c)) ?? [];

  const trace = [
    { question: 'What information is required?', answer: op.inputs.map(i => classifier.get(i).label).join(', ') || 'None' },
    { question: 'Is it sensitive?', answer: `Highest input level: ${LEVEL_NAMES[inputLevel]}` },
    { question: 'Can it be completed locally?', answer: op.local ? 'Yes' : 'No' },
    { question: 'Does it benefit from a server?', answer: remote ? remote.benefit : 'No' },
    { question: 'Can data be transformed first?', answer: remote?.transform ?? (remote ? 'No transformation defined' : 'Not applicable') },
    { question: 'Is approval necessary?', answer: !useRemote ? 'No, nothing leaves the device' : remote!.consent === 'none' ? 'No' : remote!.consent === 'every-time' ? 'Yes, for every request' : 'Yes, once (revocable)' },
    { question: 'What if offline?', answer: !useRemote ? 'Works unchanged' : remote!.offline === 'queue' ? 'Queued until reconnect' : 'Unavailable until reconnect' },
  ];

  const result = (target: Target, reason: string, needsApproval = false): Decision =>
    ({ operationId: op.id, target, reason, needsApproval, inputLevel, payloadLevel, trace });

  if (!useRemote) {
    return op.local ? result('local', 'The device can do this, so nothing is transmitted.')
      : result('blocked', 'No local or remote way to run this operation.');
  }
  if (!policy.allowRemote) return result('blocked', 'Your policy turns off all remote processing.');
  if (blocked.length) return result('blocked', `Your policy forbids sending: ${blocked.map(c => classifier.get(c).label).join(', ')}.`);
  if (payloadLevel > policy.maxRemoteLevel) {
    return result('blocked', `Payload would be ${LEVEL_NAMES[payloadLevel]}, above your limit of ${LEVEL_NAMES[policy.maxRemoteLevel]}.`);
  }
  const needsApproval = remote!.consent === 'every-time' || (remote!.consent === 'standing' && !policy.standingConsents.includes(op.id));
  if (!ctx.online) {
    return remote!.offline === 'queue' ? result('queue', 'Offline: will be sent after reconnecting if still permitted.', needsApproval)
      : result('blocked', 'Offline, and this operation cannot be queued.');
  }
  return result('remote', remote!.benefit, needsApproval);
}
