function field(node: unknown, key: string): unknown {
  return typeof node === 'object' && node !== null ? Reflect.get(node, key) : undefined;
}

function isNode(node: unknown, type: string): boolean {
  return field(node, 'type') === type;
}

/**
 * Coverage filter for decorator metadata. With `emitDecoratorMetadata`, Oxc emits
 * `typeof T === "undefined" ? Object : T` for every decorated property and constructor
 * parameter (Nest's injection and TypeORM's column mapping read this metadata). The `Object`
 * arm only runs when the module graph has a cycle, so each one is an uncovered branch that says
 * nothing about the code under test. Vitest already ignores the equivalent SWC helpers itself;
 * this matches only that generated shape, never hand-written conditions.
 */
export function ignoreDecoratorMetadata(node: object, type: string): boolean {
  if (type !== 'branch' || !isNode(node, 'ConditionalExpression')) return false;
  const test = field(node, 'test');
  const typeofOperand = field(test, 'left');
  const consequent = field(node, 'consequent');
  return (
    isNode(test, 'BinaryExpression') &&
    field(test, 'operator') === '===' &&
    isNode(typeofOperand, 'UnaryExpression') &&
    field(typeofOperand, 'operator') === 'typeof' &&
    field(field(test, 'right'), 'value') === 'undefined' &&
    isNode(consequent, 'Identifier') &&
    field(consequent, 'name') === 'Object'
  );
}
