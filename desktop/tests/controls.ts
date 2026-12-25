import { expect, type Locator } from '@playwright/test';

/** Exercise the actual menu rather than React Aria's hidden form fallback. */
export async function chooseOption(control: Locator, value: string) {
  await control.click();
  const option = control.page().locator(`[role="option"][data-value=${JSON.stringify(value)}]`);
  await expect(option).toBeVisible();
  await option.click();
  await expect(control.page().getByRole('listbox')).toHaveCount(0);
  await expect(control.locator('[data-selected-value]')).toHaveAttribute(
    'data-selected-value',
    value,
  );
}

export async function expectChoice(control: Locator, value: string) {
  await expect(control.locator('[data-selected-value]')).toHaveAttribute(
    'data-selected-value',
    value,
  );
}
