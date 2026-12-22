import React from 'react';
import { Badge } from '@/components/ui/badge';

/**
 * The small green "Repeat" mark under a buyer's name: a customer who ordered from this store before.
 * One look on every list that shows it (GT-1058 Orders, GT-1065 Abandoned carts and the cart page);
 * `title` is the hover text saying how often.
 */
const RepeatBadge: React.FC<{ title: string }> = ({ title }) => (
  <Badge variant="outline" className="mt-0.5 border-good bg-good-bg px-1.5 py-0 text-[10px] text-good-ink" title={title}>
    Repeat
  </Badge>
);

/** "Ordered once before", "Ordered 3 times before": the hover text of a cart's Repeat mark. */
export const orderedBefore = (n: number) => `Ordered ${n === 1 ? 'once' : `${n} times`} before`;

export default RepeatBadge;
