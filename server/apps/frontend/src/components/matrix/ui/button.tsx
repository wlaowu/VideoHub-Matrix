import type { ComponentProps } from 'react';
import clsx from 'clsx';
import { Button as PostizButton } from '@gitroom/react/form/button';
import { controlFocus } from './focus';

type ButtonProps = ComponentProps<typeof PostizButton> & {
  variant?:
    | 'editor'
    | 'navigation'
    | 'section'
    | 'quiet'
    | 'danger'
    | 'icon'
    | 'toolbar'
    | 'destructive';
};

export function Button({ variant, className, loading, ...props }: ButtonProps) {
  return (
    <PostizButton
      {...props}
      data-matrix-action={variant ?? (props.secondary ? 'secondary' : 'primary')}
      disabled={props.disabled || loading}
      aria-busy={loading || props['aria-busy']}
      // Preserve the name and width. Postiz's inline spinner loses its border on resize.
      innerClassName={clsx(props.innerClassName, loading && 'opacity-0')}
      className={clsx(
        controlFocus,
        variant === 'editor' && '!bg-customColor45',
        loading &&
          '!opacity-100 before:absolute before:size-5 before:rounded-full before:border-2 before:border-current before:border-r-transparent motion-safe:before:animate-spin',
        className,
      )}
    />
  );
}
