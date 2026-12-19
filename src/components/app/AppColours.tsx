import React from 'react';
import { Btn, Field, SectionCard, TextInput } from '@/components/erp';

/**
 * The app's two own colours (`brand.main_color`, `brand.button_color`): a colour is `#` and six
 * hexadecimal digits, or not set. The server refuses anything else, so the page refuses it first.
 */
export const COLOUR_RE = /^#[0-9a-fA-F]{6}$/;
export const COLOUR_WORDS = 'Write the colour as # and six letters or digits, for example #16140F';

/** The words of the first broken colour, or null when both are fine. */
export function colourProblem(doc: Record<string, any>): string | null {
  for (const [k, name] of [['main_color', 'Main colour'], ['button_color', 'Button colour']] as const) {
    const v = doc?.brand?.[k];
    if (typeof v === 'string' && v.trim() && !COLOUR_RE.test(v.trim())) return `${name}: ${COLOUR_WORDS}`;
  }
  return null;
}

/** Black or white, whichever reads better on the colour (WCAG contrast). */
export function readableOn(hex: string): '#000000' | '#FFFFFF' {
  const lin = (i: number) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const l = 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
  return (1.05 / (l + 0.05)) >= ((l + 0.05) / 0.05) ? '#FFFFFF' : '#000000';
}

const ColourField: React.FC<{ label: string; hint: string; value: string; onChange: (v: string | undefined) => void; disabled: boolean }> = ({
  label, hint, value, onChange, disabled,
}) => {
  const ok = COLOUR_RE.test(value.trim());
  const bad = value.trim() !== '' && !ok;
  return (
    <Field label={label}>
      <div className="flex flex-wrap items-center gap-2">
        <input type="color" aria-label={`${label}, pick`} value={ok ? value.trim() : '#000000'} disabled={disabled}
          onChange={(e) => onChange(e.target.value.toUpperCase())} className="h-9 w-12 cursor-pointer rounded border border-gray-200 bg-white p-0.5" />
        <TextInput value={value} placeholder="#16140F" disabled={disabled} maxLength={7} className="w-32 font-mono"
          onChange={(e) => onChange(e.target.value.trim() || undefined)} />
        <Btn size="sm" variant="outline" disabled={disabled || !value} onClick={() => onChange(undefined)}>Use the app's own</Btn>
      </div>
      <span className="text-xs text-gray-500">{hint}</span>
      {bad && <span className="text-xs text-red-700" role="alert">{COLOUR_WORDS}</span>}
    </Field>
  );
};

export const AppColours: React.FC<{ main: string; button: string; disabled: boolean; set: (key: 'main_color' | 'button_color', v: string | undefined) => void }> = ({
  main, button, disabled, set,
}) => {
  const mainOk = COLOUR_RE.test(main.trim());
  const buttonOk = COLOUR_RE.test(button.trim());
  return (
    <SectionCard title="App colours" description="Two colours that belong to the app alone. Leave a colour empty and the app keeps the colour it was built with.">
      <div className="grid gap-6 md:grid-cols-[1fr_16rem]">
        <div className="space-y-4">
          <ColourField label="Main colour" value={main} disabled={disabled} onChange={(v) => set('main_color', v)}
            hint="The top bar, headings and the marks that show what is chosen. Pick a dark colour so words stay easy to read." />
          <ColourField label="Button colour" value={button} disabled={disabled} onChange={(v) => set('button_color', v)}
            hint="The main buttons, such as Add to cart." />
          <p className="text-xs text-gray-500">Leave a colour empty and the app keeps the colour it was built with.</p>
        </div>
        <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-3" aria-label="Sample of the app">
          <div className="text-xs text-gray-500">How it looks</div>
          {mainOk
            ? <div className="rounded px-3 py-2 text-sm font-semibold" style={{ background: main.trim(), color: '#FFFFFF' }}>Your store</div>
            : <div className="rounded border border-dashed border-gray-400 px-3 py-2 text-xs text-gray-600">the app's own</div>}
          {buttonOk
            ? <div className="inline-block rounded px-4 py-2 text-sm font-semibold" style={{ background: button.trim(), color: readableOn(button.trim()) }}>Add to cart</div>
            : <div className="rounded border border-dashed border-gray-400 px-3 py-2 text-xs text-gray-600">the app's own</div>}
        </div>
      </div>
    </SectionCard>
  );
};
