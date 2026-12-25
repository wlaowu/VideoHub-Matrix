import assert from 'node:assert/strict';
import test from 'node:test';
import { expect } from '@playwright/test';
import { login, openFrontend } from './web-support.mjs';

function settingsWrite(page, resource) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/admin-api/' + resource &&
      response.request().method() === 'POST',
  );
}

test('SMTP profiles save independently and reload with both credential fields empty', async (t) => {
  const { page } = await openFrontend(t);
  await login(page, '/admin/mail-settings');
  const providers = page.getByRole('group', { name: '选择邮箱配置' });
  await providers.getByRole('button', { name: 'Google Gmail' }).click();
  await expect(page.getByLabel('发信服务器')).toHaveValue('smtp.gmail.com');
  await expect(page.getByLabel('发信服务器')).toHaveAttribute('readonly', '');
  const gmailPassword = page.getByLabel('Google 应用专用密码');
  await expect(gmailPassword).toBeEditable();
  await gmailPassword.fill('synthetic-application-password');
  await page.getByLabel('发信账号').fill('billing@example.test');
  await expect(gmailPassword).toHaveValue('synthetic-application-password');
  await page.getByRole('switch', { name: '通过代理发信' }).check();
  await page.getByLabel('代理地址').fill('socks5h://test:synthetic@127.0.0.1:1080');
  const save = settingsWrite(page, 'mail-settings');
  await page.getByRole('button', { name: '仅保存配置' }).click();
  const saved = await save;
  assert.equal(saved.status(), 200);
  assert.equal((await saved.json()).active, '');
  await expect(page.getByText('已保存这套邮箱配置。')).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Google 应用专用密码')).toHaveValue('');
  await expect(page.getByLabel('代理地址')).toHaveValue('');
  await expect(page.getByRole('switch', { name: '通过代理发信' })).toBeChecked();
  await providers.getByRole('button', { name: '网易 163' }).click();
  await expect(page.getByLabel('发信服务器')).toHaveValue('smtp.163.com');
  await expect(page.getByLabel('发信账号')).toHaveValue('');
  await providers.getByRole('button', { name: '自定义邮箱' }).click();
  await expect(page.getByLabel('发信服务器')).toBeEditable();
  await page.getByRole('combobox', { name: '连接方式' }).click();
  await page.getByRole('option', { name: '直接加密（SSL/TLS）' }).click();
  await expect(page.getByLabel('端口')).toHaveValue('465');
  await page.getByRole('combobox', { name: '连接方式' }).click();
  await page.getByRole('option', { name: '连接后加密（STARTTLS）' }).click();
  await expect(page.getByLabel('端口')).toHaveValue('587');
  await providers.getByRole('button', { name: 'Google Gmail' }).click();
  const activate = settingsWrite(page, 'mail-settings');
  await page.getByRole('button', { name: '保存并用于发信' }).click();
  const activated = await activate;
  const activation = activated.request().postDataJSON();
  assert.equal(activation.password, '');
  assert.equal(Object.hasOwn(activation, 'proxy'), false);
  assert.equal((await activated.json()).active, 'gmail');
  await expect(page.getByText('当前发信邮箱：Google Gmail')).toBeVisible();

  await page.getByRole('switch', { name: '通过代理发信' }).uncheck();
  const remove = settingsWrite(page, 'mail-settings');
  await page.getByRole('button', { name: '保存邮件设置' }).click();
  const removed = await remove;
  assert.equal(removed.request().postDataJSON().proxy, '');
  const profile = (await removed.json()).profiles.gmail;
  assert.equal(profile.has_proxy, false);
  assert.equal(profile.has_password, true);
  assert.equal(Object.hasOwn(profile, 'password'), false);
  assert.equal(Object.hasOwn(profile, 'proxy'), false);
});

async function uploadImage(page, type, noisy) {
  const data = await page.evaluate(
    ({ type, noisy }) => {
      const canvas = document.createElement('canvas');
      canvas.width = noisy ? 1280 : 32;
      canvas.height = noisy ? 1024 : 32;
      const context = canvas.getContext('2d');
      if (noisy) {
        const rgba = context.createImageData(canvas.width, canvas.height);
        let random = 1234;
        for (let offset = 0; offset < rgba.data.length; offset += 4) {
          random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
          rgba.data[offset] = random >>> 24;
          rgba.data[offset + 1] = (random >>> 16) & 255;
          rgba.data[offset + 2] = (random >>> 8) & 255;
          rgba.data[offset + 3] = 255;
        }
        context.putImageData(rgba, 0, 0);
      } else {
        context.fillRect(0, 0, 24, 24);
      }
      return canvas.toDataURL(type).split(',')[1];
    },
    { type, noisy },
  );
  return {
    name: type === 'image/png' ? 'contact.png' : 'contact.jpg',
    mimeType: type,
    buffer: Buffer.from(data, 'base64'),
  };
}

test('review contacts upload bounded images, retain keyboard focus while reordering, and save exact bigint revisions', async (t) => {
  const { page, pool } = await openFrontend(t);
  await login(page, '/admin/system-settings');
  await expect(page.getByRole('heading', { name: '注册审核联系方式' })).toBeVisible();
  await pool.query('update review_contacts set revision=9007199254740993 where id=1');
  await page.reload();
  await page.getByLabel('扫码提示语').fill('扫码后请备注注册邮箱。');
  const add = page.getByRole('button', { name: '添加二维码' });
  const png = await uploadImage(page, 'image/png', true);
  assert.ok(png.buffer.length > 256 * 1024);
  const jpg = await uploadImage(page, 'image/jpeg', false);
  for (const [index, label, image] of [
    [1, '微信客服', png],
    [2, '备用客服', jpg],
  ]) {
    await add.click();
    const row = page.getByRole('group', { name: '二维码 ' + index, exact: true });
    await row.getByLabel('显示名称').fill(label);
    if (index === 1) {
      await row.getByLabel('上传图片').setInputFiles({
        name: 'invalid.png',
        mimeType: 'image/png',
        buffer: Buffer.from('invalid image bytes'),
      });
      await expect(page.getByRole('alert')).toHaveText('请选择 PNG 或 JPG 图片。');
    }
    await row.getByLabel('上传图片').setInputFiles(image);
    const preview = row.getByRole('img', { name: label + '预览' });
    await expect(preview).toBeVisible();
    const [width, height, size] = await preview.evaluate(async (img) => {
      await img.decode();
      return [img.naturalWidth, img.naturalHeight, atob(img.src.split(',')[1]).length];
    });
    assert.ok(width >= 1 && width <= 1024 && height >= 1 && height <= 1024);
    assert.ok(size > 0 && size <= 256 * 1024);
  }
  const move = page.getByRole('button', { name: '上移 备用客服', exact: true });
  await move.focus();
  await page.keyboard.press('Enter');
  await expect(move).toBeFocused();
  await expect(page.getByText('备用客服已移至第 1 位。')).toBeAttached();
  const save = settingsWrite(page, 'review-contacts');
  await page.getByRole('button', { name: '保存联系方式' }).click();
  const saved = await save;
  assert.equal(saved.status(), 200);
  assert.match(saved.request().postData(), /"revision":9007199254740993(?:,|})/);
  const stored = (await pool.query('select revision, items from review_contacts where id=1'))
    .rows[0];
  assert.equal(stored.revision, '9007199254740994');
  assert.deepEqual(
    stored.items.map(({ label }) => label),
    ['备用客服', '微信客服'],
  );

  await page.reload();
  await expect(
    page.getByRole('group', { name: '二维码 1', exact: true }).getByLabel('显示名称'),
  ).toHaveValue('备用客服');
  await page.getByRole('button', { name: '移除 备用客服', exact: true }).click();
  await expect(
    page.getByRole('group', { name: '二维码 1', exact: true }).getByLabel('显示名称'),
  ).toHaveValue('微信客服');
  await pool.query(
    "update review_contacts set revision=revision+1, message='其他管理员更新的提示语' where id=1",
  );
  const conflict = settingsWrite(page, 'review-contacts');
  await page.getByRole('button', { name: '保存联系方式' }).click();
  assert.equal((await conflict).status(), 409);
  await expect(page.getByRole('alert')).toHaveText('联系方式已被更新。请重新读取设置后再保存。');
  await page.getByRole('button', { name: '重新读取设置' }).click();
  await page.getByRole('button', { name: '放弃修改并离开' }).click();
  await expect(page.getByLabel('扫码提示语')).toHaveValue('其他管理员更新的提示语');
  await expect(page.getByRole('group', { name: '二维码 2', exact: true })).toBeVisible();
});
