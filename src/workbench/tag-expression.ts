import { isObject, type TagViewExpression } from '../types';

export function tagViewExpression(value?: unknown): TagViewExpression {
  const input = isObject(value) ? value : {};
  return { mode: input.mode === 'regex' ? 'regex' : 'template',
    template: typeof input.template === 'string' ? input.template : '',
    pattern: typeof input.pattern === 'string' ? input.pattern : '',
    replacement: typeof input.replacement === 'string' ? input.replacement : '$1',
    flags: typeof input.flags === 'string' ? input.flags : '' };
}

export function tagExpressionActive(expression?: TagViewExpression): boolean {
  return !!expression && !!(expression.mode === 'regex' ? expression.pattern : expression.template).trim();
}

export function validateTagExpression(expression: TagViewExpression): void {
  if (expression.mode === 'regex' && tagExpressionActive(expression)) new RegExp(expression.pattern, expression.flags);
}

/** Run in a worker: matching may be expensive, and blank labels deliberately leave tags separate. */
export function tagRegexLabels(names: string[], expression: TagViewExpression): string[] {
  const regex = new RegExp(expression.pattern, expression.flags);
  return names.map(name => {
    regex.lastIndex = 0;
    if (!regex.test(name)) return '';
    regex.lastIndex = 0;
    return name.replace(regex, expression.replacement).trim();
  });
}

export type TagRegexEvaluator = (names: string[], expression: TagViewExpression) => Promise<string[]>;
