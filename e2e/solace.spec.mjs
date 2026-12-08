import { expect, test } from '@playwright/test';

const workspaceNav = (page) => page.getByRole('complementary', { name: 'Workspace navigation' });
const noteTitle = (page) => page.getByRole('main').getByRole('textbox', { name: 'Note title' });
const noteBody = (page) => page.getByRole('main').getByRole('textbox', { name: 'Note body' });

async function seedNote(request, title, text, folderId = null) {
  const response = await request.post('/api/notes', {
    data: {
      title,
      folderId,
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
    },
  });
  await expect(response).toBeOK();
  return response.json();
}

async function createFolder(page, name) {
  const form = page.getByRole('dialog', { name: 'New folder' });
  await form.getByLabel('Folder name').fill(name);
  await form.getByRole('button', { name: 'Create folder', exact: true }).click();
  await expect(page.getByRole('main').getByRole('heading', { name, exact: true })).toBeVisible();
}

test('create and autosave a note, search its body, and move it out of a nested folder', async ({ page }) => {
  await page.goto('/');
  const sidebar = workspaceNav(page);
  await sidebar.getByRole('button', { name: 'New folder', exact: true }).click();
  await createFolder(page, 'CI Projects');

  await page.getByRole('button', { name: 'Folder actions', exact: true }).click();
  await page.getByRole('button', { name: 'New subfolder', exact: true }).click();
  await createFolder(page, 'CI Planning');

  await page.getByRole('button', { name: 'New note', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'New note' });
  await create.getByLabel('Note title').fill('CI launch plan');
  await create.getByRole('button', { name: 'Create note', exact: true }).click();
  await expect(noteTitle(page)).toHaveValue('CI launch plan');

  const saved = page.waitForResponse((response) =>
    response.request().method() === 'PATCH' && /^\/api\/notes\/[^/]+$/.test(new URL(response.url()).pathname));
  await noteBody(page).fill('Hand off the equipment before orientation.');
  expect((await saved).ok()).toBe(true);

  await page.reload();
  await expect(noteBody(page)).toHaveText('Hand off the equipment before orientation.');
  await sidebar.getByRole('button', { name: /^Search notes/ }).click();
  const search = page.getByRole('dialog', { name: 'Search' });
  await search.getByRole('textbox', { name: 'Search notes and folders' }).fill('equipment before orientation');
  await search.getByRole('button', { name: /^CI launch plan/ }).click();
  await expect(noteTitle(page)).toHaveValue('CI launch plan');

  await page.getByRole('button', { name: 'Note actions', exact: true }).click();
  await page.getByRole('button', { name: 'Move note', exact: true }).click();
  const move = page.getByRole('dialog', { name: 'Move note' });
  await move.getByLabel('Move to').selectOption({ label: 'CI Projects' });
  await move.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(move).toBeHidden();
  await sidebar.getByRole('button', { name: 'CI Projects', exact: true }).click();
  await expect(page.getByRole('main').getByRole('button', { name: 'CI launch plan', exact: true })).toBeVisible();
});

test('capture Markdown into Inbox, append to the note, and restore its first version', async ({ page, request }) => {
  await page.goto('/');
  const sidebar = workspaceNav(page);
  await sidebar.getByRole('button', { name: 'All notes', exact: true }).click();
  await sidebar.getByRole('button', { name: 'Paste from ChatGPT', exact: true }).click();
  const capture = page.getByRole('dialog', { name: 'Paste from ChatGPT' });
  await capture.getByLabel('ChatGPT reply').fill([
    '# CI captured reply',
    '',
    '## Onboarding',
    '',
    '- [ ] Request access',
    '',
    '[Orientation guide](https://example.com/orientation)',
  ].join('\n'));
  await capture.getByRole('button', { name: 'Save note', exact: true }).click();
  await expect(noteTitle(page)).toHaveValue('CI captured reply');
  await expect(noteBody(page).getByRole('heading', { name: 'Onboarding', exact: true })).toBeVisible();
  const checklist = noteBody(page).getByRole('checkbox');
  await expect(checklist).toBeVisible();
  await expect(checklist).not.toBeChecked();
  const link = noteBody(page).getByRole('link', { name: 'Orientation guide', exact: true });
  await expect(link).toHaveAttribute('href', 'https://example.com/orientation');
  await link.click();
  const openLink = page.getByRole('button', { name: 'Open link', exact: true });
  await expect(openLink).toBeVisible();
  await page.getByRole('button', { name: 'Close link preview', exact: true }).click();
  await expect(openLink).toBeHidden();

  const workspace = await request.get('/api/workspace');
  await expect(workspace).toBeOK();
  const { folders, notes } = await workspace.json();
  const inbox = folders.find((folder) => folder.name === 'Inbox');
  expect(inbox?.id).toBeTruthy();
  expect(notes.find((note) => note.title === 'CI captured reply')?.folderId).toBe(inbox.id);

  await sidebar.getByRole('button', { name: 'Paste from ChatGPT', exact: true }).click();
  await capture.getByRole('button', { name: 'Append to this note', exact: true }).click();
  await capture.getByLabel('ChatGPT reply').fill('# Follow-up\n\nConfirm lunch plans.');
  await capture.getByRole('button', { name: 'Append reply', exact: true }).click();
  await expect(noteBody(page)).toContainText('Confirm lunch plans.');

  await page.getByRole('button', { name: 'Note actions', exact: true }).click();
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Version history' });
  await expect(history.getByRole('button', { name: /^Version 1\b/ })).toBeVisible();
  const preview = history.getByRole('region', { name: 'Version preview' });
  await expect(preview.getByRole('textbox', { name: 'Note body' })).toContainText('Request access');
  await expect(preview.getByRole('textbox', { name: 'Note body' })).not.toContainText('Confirm lunch plans.');
  await history.getByRole('button', { name: 'Restore version', exact: true }).click();
  await expect(history).toBeHidden();
  await expect(noteBody(page)).toContainText('Request access');
  await expect(noteBody(page)).not.toContainText('Confirm lunch plans.');
});

test('create a collection, add an entry, and keep the data after a browser reload', async ({ page, request }) => {
  await page.goto('/');
  await workspaceNav(page).getByRole('button', { name: 'Collections', exact: true }).click();
  await page.getByRole('button', { name: 'New collection', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'New collection' });
  await create.getByLabel('Collection name').fill('CI Backpack Shortlist');
  await create.getByRole('button', { name: 'Create collection', exact: true }).click();

  await page.getByRole('button', { name: 'New entry', exact: true }).click();
  const entry = page.getByRole('dialog', { name: 'New entry' });
  await entry.getByLabel('Entry title').fill('CI Sample Backpack');
  await entry.getByRole('button', { name: 'Save entry', exact: true }).click();
  await expect(entry).toBeHidden();
  const savedEntry = page.getByRole('region', { name: 'Collection table' }).getByRole('button', { name: 'CI Sample Backpack', exact: true });
  await expect(savedEntry).toBeVisible();

  await page.reload();
  await page.getByRole('combobox', { name: 'Open collection' }).selectOption({ label: 'CI Backpack Shortlist' });
  await expect(savedEntry).toBeVisible();
  const response = await request.get('/api/collections');
  await expect(response).toBeOK();
  const { collections } = await response.json();
  const collection = collections.find((item) => item.title === 'CI Backpack Shortlist');
  expect(collection?.rows.map((item) => item.title)).toContain('CI Sample Backpack');
});

test('open a due task and reopen the same dated note from Calendar', async ({ page, request }) => {
  await page.goto('/');
  const sidebar = workspaceNav(page);
  await sidebar.getByRole('button', { name: 'Paste from ChatGPT', exact: true }).click();
  const capture = page.getByRole('dialog', { name: 'Paste from ChatGPT' });
  await capture.getByLabel('ChatGPT reply').fill('# CI Calendar tasks\n\n- [ ] Review leap-day paperwork 📅 2040-02-29');
  await capture.getByRole('button', { name: 'Save note', exact: true }).click();
  await expect(noteTitle(page)).toHaveValue('CI Calendar tasks');

  await sidebar.getByRole('button', { name: 'Calendar', exact: true }).click();
  await page.getByLabel('Jump to date').fill('2040-02-29');
  const selected = page.getByRole('region', { name: 'Selected date' });
  await expect(selected.getByRole('button', { name: /^Review leap-day paperwork/ })).toBeVisible();
  await selected.getByRole('button', { name: 'Create daily note', exact: true }).click();
  await expect(noteTitle(page)).toHaveValue(/February 29, 2040/);
  const noteUrl = page.url();

  await sidebar.getByRole('button', { name: 'Calendar', exact: true }).click();
  await selected.getByRole('button', { name: 'Open daily note', exact: true }).click();
  await expect(page).toHaveURL(noteUrl);
  const { days } = await (await request.get('/api/daily-notes')).json();
  expect(days.filter(day => day.date === '2040-02-29')).toHaveLength(1);
});

test('open a note from All Notes, focus the editor, and reopen formatted content', async ({ page, request }) => {
  const title = 'Library release checklist';
  const text = 'Confirm permissions before moving files.';
  const note = await seedNote(request, title, text);
  await page.goto('/#view/all');
  const row = page.getByRole('main').getByRole('button', { name: title + ' Workspace', exact: true });
  await expect(row).toContainText(text);
  await row.click();

  const library = page.getByRole('complementary', { name: 'Note library' });
  const focus = page.getByRole('button', { name: 'Focus mode', exact: true });
  await expect(library.getByRole('button', { name: title, exact: true })).toHaveAttribute('aria-current', 'page');
  await focus.click();
  await expect(focus).toHaveAttribute('aria-pressed', 'true');
  await expect(library).toBeHidden();
  await focus.click();
  await expect(library).toBeVisible();

  const formatButton = page.getByRole('button', { name: 'Format', exact: true });
  await formatButton.press('Enter');
  const formatControls = page.getByRole('group', { name: 'Formatting controls' });
  await expect(formatControls.getByRole('button', { name: 'Bold', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(formatButton).toBeFocused();

  const body = noteBody(page);
  await expect(body).toHaveText(text);
  await body.press('Control+Home');
  await body.press('Shift+End');
  const formatting = page.getByRole('group', { name: 'Format selection' });
  const saved = page.waitForResponse((response) =>
    response.request().method() === 'PATCH' && new URL(response.url()).pathname === '/api/notes/' + note.id);
  await formatting.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(body.locator('strong')).toHaveText(text);
  expect((await saved).ok()).toBe(true);

  await page.reload();
  await expect(noteTitle(page)).toHaveValue(title);
  await expect(noteBody(page).locator('strong')).toHaveText(text);
});

test.describe('phone layout', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('shows the dark workspace and keeps capture and note controls in reach', async ({ page }) => {
    await page.goto('/');
    await expect(noteTitle(page)).toHaveValue('Welcome to Solace');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    const sidebarButton = page.getByRole('button', { name: 'Open sidebar', exact: true });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 740 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      expect((await sidebarButton.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
    await sidebarButton.click();
    await workspaceNav(page).getByRole('button', { name: 'Paste from ChatGPT', exact: true }).click();
    const capture = page.getByRole('dialog', { name: 'Paste from ChatGPT' });
    await expect(capture).toBeVisible();
    const reply = capture.getByLabel('ChatGPT reply');
    expect(await reply.evaluate(element => getComputedStyle(element).fontSize)).toBe('16px');
    await reply.fill('# A note from my phone\n\nThis fits on one screen.');
    await capture.getByRole('button', { name: 'Save note', exact: true }).click();
    await expect(noteTitle(page)).toHaveValue('A note from my phone');
  });

  test('returns to the same position in the light-theme note library', async ({ page, request }) => {
    const result = await request.post('/api/folders', { data: { name: 'Phone library fixture' } });
    await expect(result).toBeOK();
    const folder = await result.json();
    const title = 'Earlier trip notes';
    await seedNote(request, title, 'Bring the notes from the previous trip.', folder.id);
    for (let index = 1; index <= 20; index++) {
      await seedNote(request, 'Recent trip ' + index, 'A recent entry from the trip.', folder.id);
    }

    await page.addInitScript(() => localStorage.setItem('solace-theme', 'light'));
    await page.goto('/#folder/' + folder.id);
    const main = page.getByRole('main');
    const row = main.getByRole('button', { name: title, exact: true });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await row.scrollIntoViewIfNeeded();
    const listScroll = await main.evaluate((element) => element.scrollTop);
    expect(listScroll).toBeGreaterThan(0);
    await row.click();
    await expect(noteTitle(page)).toHaveValue(title);
    await expect(page.getByRole('complementary', { name: 'Note library' })).toBeHidden();

    await page.getByRole('button', { name: 'Back to notes', exact: true }).click();
    await expect(page).toHaveURL(new RegExp('#folder/' + folder.id + '$'));
    await expect(row).toBeInViewport();
    await expect.poll(() => main.evaluate((element) => element.scrollTop)).toBeCloseTo(listScroll, 0);
  });
});
