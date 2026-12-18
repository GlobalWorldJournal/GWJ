import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useMediaQuery } from '../lib/useMediaQuery';

const COLUMN_COUNT = 3;
/** How many of the trailing items may be left out to level the columns. */
const MAX_DROPPED = 3;
const TABLET_QUERY = '(min-width: 40rem)';
const DESKTOP_QUERY = '(min-width: 64rem)';

/**
 * Splits items (by measured height) across columns so the columns end level.
 * The first two items head the first two columns; the rest go to whichever
 * column is shortest. Trailing items may be dropped when leaving them out
 * levels the columns better; among equally level results the one that keeps
 * more items wins. Returns the item indexes of each column, in reading order.
 */
export function balanceColumns(
  heights: readonly number[],
  columns: number = COLUMN_COUNT,
  maxDropped: number = MAX_DROPPED,
): number[][] {
  let best: { cols: number[][]; spread: number } | null = null;
  const smallest = Math.max(
    Math.min(Math.max(columns, COLUMN_COUNT), heights.length),
    heights.length - maxDropped,
  );
  for (let count = heights.length; count >= smallest; count -= 1) {
    const cols: number[][] = Array.from({ length: columns }, () => []);
    const filled: number[] = Array.from({ length: columns }, () => 0);
    for (let i = 0; i < count; i += 1) {
      let target = i < columns ? i : 0;
      if (i >= columns) {
        for (let c = 1; c < columns; c += 1) {
          if ((filled[c] ?? 0) < (filled[target] ?? 0)) target = c;
        }
      }
      cols[target]?.push(i);
      filled[target] = (filled[target] ?? 0) + (heights[i] ?? 0);
    }
    const spread = Math.max(...filled) - Math.min(...filled);
    if (best === null || spread < best.spread) best = { cols, spread };
  }
  return best?.cols ?? [];
}

export interface BalancedItem {
  key: string;
  node: ReactNode;
}

// Measure the rule and padding with each story. Removing the outer edges
// subtracts the same amount from every column, regardless of its story count.
const ITEM_CLASS = 'border-t border-rule py-3';
const VISIBLE_ITEM = `${ITEM_CLASS} first:border-t-0 first:pt-0 last:pb-0`;

/** The measuring layer occupies the first grid track without contributing height. */
export function BalancedColumns({ items }: { items: readonly BalancedItem[] }) {
  const tablet = useMediaQuery(TABLET_QUERY);
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const count = desktop ? COLUMN_COUNT : tablet ? 2 : 1;
  const measureRef = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState<number[][]>([]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the measured nodes are replaced whenever `items` changes
  useLayoutEffect(() => {
    const root = measureRef.current;
    if (!root) return;
    const nodes = Array.from(root.children);
    const compute = () => {
      const next = balanceColumns(
        nodes.map((node) => node.getBoundingClientRect().height),
        count,
      );
      setColumns((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
      );
    };
    compute();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(compute);
    for (const node of nodes) observer.observe(node);
    return () => observer.disconnect();
  }, [count, items]);

  if (count === 1) {
    return (
      <div>
        {items.map((item) => (
          <div key={item.key} className={VISIBLE_ITEM}>
            {item.node}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="relative grid grid-cols-2 gap-x-8 lg:grid-cols-3">
      <div
        ref={measureRef}
        aria-hidden="true"
        inert
        className="pointer-events-none invisible absolute inset-x-0 top-0 col-start-1 col-end-2 h-0 overflow-hidden"
      >
        {items.map((item) => (
          <div key={item.key} className={ITEM_CLASS}>
            {item.node}
          </div>
        ))}
      </div>
      {columns.map((column, c) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: columns are fixed positions
          key={c}
          className={
            c === 0
              ? 'min-w-0'
              : 'relative min-w-0 before:absolute before:inset-y-0 before:-left-4 before:w-px before:bg-rule'
          }
        >
          {column.map((index) => {
            const item = items[index];
            return item ? (
              <div key={item.key} className={VISIBLE_ITEM}>
                {item.node}
              </div>
            ) : null;
          })}
        </div>
      ))}
    </div>
  );
}
