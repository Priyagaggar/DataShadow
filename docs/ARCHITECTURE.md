# Architecture

## Data flow

```mermaid
flowchart LR
  subgraph Device["Your browser"]
    UI[Application UI] --> DB[(IndexedDB: raw records)]
    DB --> INT[Local intelligence: reports, patterns, questions]
    INT --> UI
    DB --> CL[Classification] --> DEC{Privacy decision}
    DEC -- local --> INT
    DEC -- analysis --> TR[Transform to insight packet] --> OK{Your approval}
    OK -- deny --> RULES[On-device rules] --> UI
    OK -- approve --> GW[Gateway: records, then sends]
    DB -- backup --> ENC[AES-256-GCM] --> GW
    GW --> VAL[Validate response] --> REC[Reattach local records] --> UI
  end
  subgraph Server
    AN[Strict packet validator] --> AI[Claude, or fixed rules]
    VAULT[(Ciphertext + version)]
    AUTH[(Email + scrypt hash)]
  end
  GW -- insight packet --> AN
  GW <-- ciphertext --> VAULT
  GW -- credentials --> AUTH
  AI -- recommendations by ref --> GW
```

## Modules

| Layer | Location |
|---|---|
| Application UI | `src/ui/` |
| Local data layer, remote execution, synchronisation | `src/app/store.ts` |
| Local intelligence | `src/finance/analytics.ts`, `assistant.ts` |
| Classification, decision, transformation, gateway, encryption, merge | `src/privacy-engine/` |
| Finance adapter and wire contract | `src/finance/model.ts`, `insight.ts` |
| Server and AI processing | `server/` |

`src/privacy-engine/` imports nothing from the finance app.

## Enforcement, logging and slow networks

On-device computations run through `runLocal`, which refuses anything the Decision Engine has not marked local, and each run is written to the decision log. Remote operations are decided before sending, and the gateway itself refuses to send unless it is given a remote decision (plus approval where the decision asks for it). A test fails if other code in `src/` uses a network API, apart from the data-free status check. These checks guard against mistakes, not against hostile code. This is a convention in the application code: nothing stops a new developer calling an analytics function directly. Form-time helpers (the category preview, search and filtering) are not logged.

Requests time out (15 s by default, 30 s for backup, 90 s for analysis). Slow or failed work stays queued and retries with backoff while the page is open. An analysis is attempted at most three times; a timed-out request may still have reached the server, so a retry can repeat a billed AI call. Network quality is not predicted.

## Reusing the engine in another application

```ts
import { Classifier, Level, decide, DEFAULT_POLICY, type Operation } from './privacy-engine/index.ts';

const classifier = new Classifier<Visit>()
  .define({ id: 'diagnosis', label: 'Diagnosis', level: Level.HIGHLY_SENSITIVE, why: 'Health' },
          { id: 'symptom-group', label: 'Symptom group', level: Level.SENSITIVE, why: 'Coarse health data' })
  .addRule({ classId: 'diagnosis', matches: v => !!v.diagnosis });

const triage: Operation = {
  id: 'triage', label: 'Triage advice', inputs: ['diagnosis'], local: false,
  remote: { benefit: 'Needs a medical model', transform: 'Generalise to a symptom group',
            payloadClasses: ['symptom-group'], consent: 'every-time', offline: 'queue' },
};

decide(triage, classifier, DEFAULT_POLICY, { online: true });
```

The new application supplies its own transformation and wire validator.

## What each remote operation needs

| Operation | Sent | Reconstructed on device | Cannot be reconstructed |
|---|---|---|---|
| Analysis | Task name, random request id, months covered, up to 12 categories (rounded monthly average, change %, cadence), total of those averages, income only if enabled | Which records each recommendation refers to | Anything about withheld categories or specific merchants |
| Backup | Ciphertext, IV, base version | Everything, with the recovery key | Anything, without the key |
| Account | Email and password | Nothing | |
| Statistics | Four noised monthly values | Nothing; only group means are published, from 20 reports | Individual true values |

## Keys and recovery

- The **password** authenticates. The server stores a salted scrypt hash.
- The **recovery key** is 256 random bits made on the device. HKDF derives a non-extractable AES-GCM key, bound to the account through authenticated data. The recovery key is never sent or stored.
- A new device needs both: the password to fetch the ciphertext, the recovery key to open it.
- **Losing the recovery key means the backup is unrecoverable.** There is no reset.

## Synchronisation

The whole vault is one encrypted snapshot with a version number. A device downloads, decrypts, does a three-way merge per record, and uploads only if the result differs, naming the version it started from. A stale upload gets HTTP 409 and retries. A record edited on both sides keeps the newer edit by device clock and lists the other for review. Deletes are tombstones.

## Trust assumptions and limitations

- **Analysis is not confidential from the server.** The server, and the model provider when configured, see the packet in plaintext while processing. TLS and encryption at rest do not change this.
- **Minimised is not anonymous.** Rounded totals can still be identifying, and the server sees your IP address. The request id is random, but timing and similar values could link requests.
- **You trust the delivered code.** A compromised server could ship altered JavaScript. Malware, extensions or access to an unlocked device defeat client-side protection.
- **Local records are not encrypted at rest** by this app. The vault key is non-extractable, but code running on this origin can still use it.
- **The Inspector is the app's own log.** All user data goes through one gateway, and a content security policy limits connections to this origin. Verify independently with the browser's Network tab.
- **Ciphertext leaks size and update times.**
- **Differential privacy** applies only to the statistics feature, per report. The once-a-month limit is enforced on the device, and the Laplace sampling is not hardened against floating-point attacks.
- **Categorisation is keyword based** and will miss or mislabel purchases. A missed sensitive purchase would be counted under another category, so review the packet before approving.

## Not production ready

Before real use: TLS, persistent rate limiting (it is in memory now), email verification, password change, account deletion, session revocation across devices, pruning of old tombstones and logs, incremental sync (the vault upload limit is 3 MB), per-record budget merging (on conflict the local budget wins), and a security review. Signing in to a different account on the same browser merges the local records into that account's backup when you enable it; erase local data first.
