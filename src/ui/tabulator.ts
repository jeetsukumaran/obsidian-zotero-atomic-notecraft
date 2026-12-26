import {
  Tabulator, AccessorModule, FormatModule, FrozenColumnsModule, GroupRowsModule,
  InteractionModule, KeybindingsModule, ResizeColumnsModule, ResizeTableModule,
  SelectRowModule, SortModule, TooltipModule,
} from 'tabulator-tables';

// Shared by standalone and embedded workbenches. Accessors preserve cloned
// results from getData; the remaining modules supply the table interactions.
Tabulator.registerModule([
  AccessorModule, FormatModule, FrozenColumnsModule, GroupRowsModule,
  InteractionModule, KeybindingsModule, ResizeColumnsModule, ResizeTableModule,
  SelectRowModule, SortModule, TooltipModule,
]);

export { Tabulator };
