import Link from 'next/link';
import type { ButtonHTMLAttributes, ComponentProps } from 'react';

// The shared button. It renders the classes the product already uses (.button, .button.secondary) so existing pages and
// the new ones look the same; `ghost` and `danger` and the 36px `sm` size are new.
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm';
type Look = { variant?: ButtonVariant; size?: ButtonSize; block?: boolean; className?: string };

export function buttonClass({ variant = 'primary', size = 'md', block, className }: Look = {}) {
  return ['button', variant !== 'primary' && variant, size === 'sm' && 'compact', block && 'block', className].filter(Boolean).join(' ');
}

export function Button({ variant, size, block, className, type = 'button', ...props }: Look & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={buttonClass({ variant, size, block, className })} {...props} />;
}

/** A link used as an action: same look as the button, still an <a> for navigation. */
export function ButtonLink({ variant, size, block, className, prefetch = false, ...props }: Look & ComponentProps<typeof Link>) {
  return <Link prefetch={prefetch} className={buttonClass({ variant, size, block, className })} {...props} />;
}
