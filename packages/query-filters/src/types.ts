export type RecordID = string | number;
export type QueryNode =
  | { kind: 'all' }
  | { kind: 'and'; children: QueryNode[] }
  | { kind: 'or'; children: QueryNode[] }
  | { kind: 'not'; child: QueryNode }
  | { kind: 'field'; field: string; child: QueryNode; property?: boolean; pos: number }
  | { kind: 'exists'; field: string; pos: number }
  | { kind: 'literal'; value: string; quoted: boolean; pos: number }
  | { kind: 'regex'; value: string; flags: string; pos: number };

/** Hosts supply a graph of plain records. IDs must be unique across libraries. */
export interface QueryRecord {
  id: RecordID;
  kind: string;
  isReference?: boolean;
  fields: Record<string, string[]>;
  dates?: Record<string, string[]>;
  relations: Record<string, RecordID[]>;
  text: string[];
  textFields?: Record<string, string[]>;
  /** Missing data is different from a field known to be empty, including under negation. */
  unavailable?: string[];
}
export interface FieldSchema { fields: readonly string[]; dates?: readonly string[]; exact?: readonly string[]; }
export interface QueryOptions { similar?: boolean; target?: 'references' | 'annotations'; }
export interface MatchEvidence {
  recordID: RecordID;
  field: string;
  kind: 'literal' | 'similar' | 'regex' | 'comparison' | 'exists' | 'absence' | 'negation';
  query: string;
  value?: string;
  word?: string;
  path: string[];
}
export interface Evaluation { matched: boolean | null; evidence: MatchEvidence[]; }
export interface QueryResult { ids: RecordID[]; evidence: Record<string, MatchEvidence[]>; unknownIDs: RecordID[]; }
