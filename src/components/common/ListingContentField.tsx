import type { ReactNode } from 'react';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface ListingContentFieldProps {
  page: 'brand' | 'category';
  value: string;
  onChange: (text: string) => void;
  readOnly?: boolean;
  children?: ReactNode;
}

/** Keep stored HTML as editable source. Never mount merchant markup inside the admin. */
export function ListingContentField({ page, value, onChange, readOnly, children }: ListingContentFieldProps) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="content">{page === 'brand' ? 'Brand story' : 'Category guide'}</Label>
        {children}
      </div>
      <p id="content-location" className="text-xs text-muted-foreground">
        Shown below the products on this {page} page. Use the names shoppers search for and explain how the options differ.
      </p>
      <Textarea
        id="content"
        rows={9}
        aria-describedby="content-location content-format"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        readOnly={readOnly}
        placeholder="Write a few paragraphs about this range, its products and pack sizes."
        className="resize-y leading-relaxed"
      />
      <p id="content-format" className="text-xs text-muted-foreground">
        Use plain text or basic HTML for paragraphs, subheadings and lists. The shop may add catalogue details when this text is short or empty.
      </p>
    </div>
  );
}
