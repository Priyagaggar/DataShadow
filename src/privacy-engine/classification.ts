// Data classification. Domain-free: an application registers its own data classes and rules.

export const Level = { PUBLIC: 0, PERSONAL: 1, SENSITIVE: 2, HIGHLY_SENSITIVE: 3 } as const;
export type Level = (typeof Level)[keyof typeof Level];
export const LEVEL_NAMES = ['Public', 'Personal', 'Sensitive', 'Highly sensitive'] as const;

export interface DataClass { id: string; label: string; level: Level; why: string }

/** A rule tags a free-form record with data classes. Add rules to extend classification. */
export interface ClassificationRule<T> { classId: string; matches: (record: T) => boolean }

export class Classifier<T = unknown> {
  private classes = new Map<string, DataClass>();
  private rules: ClassificationRule<T>[] = [];

  define(...classes: DataClass[]): this {
    for (const c of classes) this.classes.set(c.id, c);
    return this;
  }

  addRule(...rules: ClassificationRule<T>[]): this {
    this.rules.push(...rules);
    return this;
  }

  /** Unknown classes fail closed: they are treated as highly sensitive. */
  get(id: string): DataClass {
    return this.classes.get(id) ?? { id, label: id, level: Level.HIGHLY_SENSITIVE, why: 'Unknown data class, treated as highly sensitive' };
  }

  all(): DataClass[] { return [...this.classes.values()]; }

  classify(record: T): DataClass[] {
    const ids = new Set(this.rules.filter(r => r.matches(record)).map(r => r.classId));
    return [...ids].map(id => this.get(id)).sort((a, b) => b.level - a.level);
  }

  maxLevel(classIds: string[]): Level {
    return classIds.reduce<Level>((m, id) => Math.max(m, this.get(id).level) as Level, Level.PUBLIC);
  }
}
