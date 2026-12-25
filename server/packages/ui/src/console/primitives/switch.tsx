// Adapted from shadcn/ui (MIT). See THIRD_PARTY_NOTICES.md.
import * as React from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cn } from '../utils';

function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'peer inline-flex h-[22px] w-10 shrink-0 cursor-pointer items-center justify-start gap-0 rounded-full border-2 border-transparent p-0 shadow-xs transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/35 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=checked]:hover:bg-[var(--primary-hover-background)] data-[state=unchecked]:bg-[#c8d3cf] data-[state=unchecked]:hover:bg-[#b9c6c1] dark:data-[state=unchecked]:bg-[#2c3f38] dark:data-[state=unchecked]:hover:bg-[#354c43]',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          'pointer-events-none block size-[18px] shrink-0 rounded-full bg-white shadow-[0_1px_3px_rgba(10,28,22,0.26),0_1px_1px_rgba(10,28,22,0.14)] ring-0 transition-transform duration-150 ease-out data-[state=checked]:translate-x-[18px] data-[state=unchecked]:translate-x-0',
        )}
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
