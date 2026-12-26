/** Transient selection in the displayed tag order, separate from filter conditions. */
export class TagSelection {
  private selected = new Set<string>();
  private anchor?: string;

  has(name: string): boolean { return this.selected.has(name); }
  get size(): number { return this.selected.size; }
  names(visible: readonly string[]): string[] { return visible.filter(name => this.has(name)); }
  clear(): void { this.selected.clear(); this.anchor = undefined; }
  all(visible: readonly string[]): void { this.selected = new Set(visible); this.anchor = visible[0]; }

  select(name: string, visible: readonly string[], additive = false, range = false): void {
    const end = visible.indexOf(name);
    if (end < 0) return;
    const start = this.anchor === undefined ? -1 : visible.indexOf(this.anchor);
    if (range && start >= 0) {
      if (!additive) this.selected.clear();
      for (const item of visible.slice(Math.min(start, end), Math.max(start, end) + 1)) this.selected.add(item);
    } else {
      if (!additive) this.selected.clear();
      if (additive && this.selected.has(name)) this.selected.delete(name); else this.selected.add(name);
      this.anchor = name;
    }
  }

  /** Hidden tags cannot remain implicit targets of a bulk action. */
  retain(visible: readonly string[]): void {
    const available = new Set(visible);
    this.selected = new Set([...this.selected].filter(name => available.has(name)));
    if (this.anchor !== undefined && !available.has(this.anchor)) this.anchor = undefined;
  }

  context(name: string, visible: readonly string[]): string[] {
    this.retain(visible);
    if (!this.has(name)) this.select(name, visible);
    return this.names(visible);
  }
}
