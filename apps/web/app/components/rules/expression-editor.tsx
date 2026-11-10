import { useState } from 'react';
import type { RuleExpression } from '~/api/generated/model';
import { AppIcon } from '~/components/app-icon';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/field';
import { Select } from '~/components/ui/select';
import {
  COMPARISONS,
  COMPARISON_LABELS,
  addChild,
  childrenOf,
  factOf,
  formatScalar,
  kindOf,
  makeComparison,
  newGroup,
  newLeaf,
  removeAt,
  replaceAt,
  switchGroup,
  unwrapNot,
  validateExpression,
  valueOf,
  wrapInNot,
  type Comparison,
  type Path,
} from '~/lib/rules';

interface EditorProps {
  value: RuleExpression;
  onChange: (next: RuleExpression) => void;
  facts: readonly string[];
  idPrefix: string;
}

interface NodeProps extends EditorProps {
  path: Path;
  node: RuleExpression;
  root: boolean;
}

const same = (a: Path, b: Path) => a.length === b.length && a.every((v, i) => v === b[i]);

function Leaf({ node, path, value, onChange, idPrefix, root }: NodeProps) {
  const kind = kindOf(node) as Comparison;
  const issues = validateExpression(node, path).filter((issue) => same(issue.path, path));
  const [raw, setRaw] = useState(() => formatScalar(valueOf(node)));
  const invalid = issues.length > 0;
  const listId = `${idPrefix}-facts`;
  const errorId = `${idPrefix}-${path.join('-')}-error`;

  const commit = (fact: string, op: Comparison, text: string) => {
    onChange(replaceAt(value, path, () => makeComparison(fact, op, text)));
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Fact"
          aria-describedby={invalid ? errorId : undefined}
          invalid={invalid}
          list={listId}
          className="w-64 font-mono"
          value={factOf(node)}
          onChange={(e) => commit(e.target.value, kind, raw)}
        />
        <Select
          aria-label="Comparison"
          value={kind}
          onChange={(e) => commit(factOf(node), e.target.value as Comparison, raw)}
        >
          {COMPARISONS.map((op) => (
            <option key={op} value={op}>
              {COMPARISON_LABELS[op]}
            </option>
          ))}
        </Select>
        <Input
          aria-label="Value"
          aria-describedby={invalid ? errorId : undefined}
          invalid={invalid}
          className="w-48"
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value);
            commit(factOf(node), kind, e.target.value);
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onChange(wrapInNot(value, path))}
        >
          Not
        </Button>
        {!root ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Remove condition"
            onClick={() => onChange(removeAt(value, path))}
          >
            <AppIcon name="common.close" size={16} />
          </Button>
        ) : null}
      </div>
      {invalid ? (
        <p id={errorId} role="alert" className="text-caption text-danger">
          {issues[0]?.message}
        </p>
      ) : null}
    </div>
  );
}

function Node(props: NodeProps) {
  const { node, path, value, onChange, root } = props;
  const kind = kindOf(node);

  if (kind === 'all' || kind === 'any') {
    const children = childrenOf(node);
    return (
      <div className="flex flex-col gap-3 rounded-md border border-border bg-surface-2 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Group type"
            size="sm"
            value={kind}
            onChange={() => onChange(switchGroup(value, path))}
          >
            <option value="all">All of these</option>
            <option value="any">Any of these</option>
          </Select>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange(wrapInNot(value, path))}
          >
            Not
          </Button>
          {!root ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Remove group"
              onClick={() => onChange(removeAt(value, path))}
            >
              <AppIcon name="common.close" size={16} />
            </Button>
          ) : null}
        </div>
        <div className="flex flex-col gap-3 border-l-2 border-border pl-3">
          {children.map((child, index) => (
            <Node key={index} {...props} node={child} path={[...path, index]} root={false} />
          ))}
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onChange(addChild(value, path, newLeaf()))}
          >
            <AppIcon name="common.plus" size={16} />
            Condition
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onChange(addChild(value, path, newGroup('any')))}
          >
            <AppIcon name="common.plus" size={16} />
            Group
          </Button>
        </div>
      </div>
    );
  }

  if (kind === 'not') {
    const inner = (node as { not: RuleExpression }).not;
    return (
      <div className="flex flex-col gap-2 rounded-md border border-dashed border-border-strong p-3">
        <div className="flex items-center gap-2 text-small font-medium">
          Not
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange(unwrapNot(value, path))}
          >
            Remove Not
          </Button>
        </div>
        <Node {...props} node={inner} path={[...path, 0]} root={false} />
      </div>
    );
  }

  return <Leaf {...props} />;
}

export function ExpressionEditor(props: EditorProps) {
  return (
    <>
      <Node {...props} node={props.value} path={[]} root />
      <datalist id={`${props.idPrefix}-facts`}>
        {props.facts.map((fact) => (
          <option key={fact} value={fact} />
        ))}
      </datalist>
    </>
  );
}
