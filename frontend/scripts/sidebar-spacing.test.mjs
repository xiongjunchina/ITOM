import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [appRoot, styles] = await Promise.all([
  readFile(new URL('../src/i18n/AppRoot.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

test('internal sidebar keeps the approved medium-density navigation rhythm', () => {
  assert.match(appRoot, /Menu:\s*\{[^}]*itemHeight:\s*38[^}]*itemMarginBlock:\s*2[^}]*\}/);
  assert.match(styles, /\.workbench-c \.app-menu \.ant-menu-item,[\s\S]*?\.workbench-c \.app-menu \.ant-menu-submenu-title/);
  assert.match(styles, /\.app-menu \.ant-menu-title-content \{ white-space: nowrap; \}/);
});
