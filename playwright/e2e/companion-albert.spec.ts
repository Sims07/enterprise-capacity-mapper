import { expect, test } from '../fixtures';

test.use({ serviceWorkers: 'block' });

test('Albert utilise la clé de session sans la persister', async ({ page }) => {
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url !== 'https://albert.api.etalab.gouv.fr/v1/chat/completions') return nativeFetch(input, init);
      const authenticated = new Headers(init?.headers).get('Authorization') === 'Bearer fake-albert-key';
      return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: 'Réponse Albert authentifiée.\n\n| Domaine | Code |\n\n\\|---|---|\n\n\\| **GS** | GCS |\n\n\\| CFP | GAS |\n\nConclusion.' } }] }), {
        status: authenticated ? 200 : 401, headers: { 'Content-Type': 'application/json' },
      }));
    };
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId('companion-launcher').click();
  await page.getByTestId('companion-settings-toggle').click();
  await page.getByTestId('companion-provider').selectOption('albert');
  await expect(page.getByTestId('companion-provider-endpoint')).toHaveValue('https://albert.api.etalab.gouv.fr');
  await page.getByTestId('companion-provider-key').fill('fake-albert-key');
  await page.getByTestId('companion-provider-enabled').check();
  await page.getByTestId('companion-mode-conversation').click();
  await page.getByTestId('companion-question').fill('Analyse la cartographie');
  await page.getByTestId('companion-submit').click();
  await expect(page.getByTestId('companion-answer')).toContainText('Réponse Albert authentifiée.');
  const table = page.getByTestId('companion-answer').getByRole('table');
  await expect(table.getByRole('columnheader')).toHaveCount(2);
  await expect(table.getByRole('row')).toHaveCount(3);
  await expect(table.getByRole('cell', { name: 'GS', exact: true }).locator('strong')).toHaveText('GS');
  await expect(page.getByTestId('companion-answer')).toContainText('Conclusion.');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('fake-albert-key');
});

test('Albert affiche une réponse avant la fin du flux SSE', async ({ page }) => {
  await page.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    const controls = window as Window & { __finishAlbert?: () => void };
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (!url.endsWith('/v1/chat/completions')) return nativeFetch(input, init);
      if (!JSON.parse(String(init?.body)).stream) return Promise.resolve(new Response('Streaming requis', { status: 400 }));
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Première partie."}}]}\n\n'));
          controls.__finishAlbert = () => {
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":" Conclusion."}}]}\n\ndata: [DONE]\n\n'));
            controller.close();
          };
        },
      });
      return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    };
  });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId('companion-launcher').click();
  await page.getByTestId('companion-settings-toggle').click();
  await page.getByTestId('companion-provider').selectOption('albert');
  await page.getByTestId('companion-provider-key').fill('fake-albert-key');
  await page.getByTestId('companion-provider-enabled').check();
  await page.getByTestId('companion-mode-conversation').click();
  await page.getByTestId('companion-question').fill('Analyse la cartographie');
  await page.getByTestId('companion-submit').click();
  await expect(page.getByTestId('companion-answer')).toContainText('Première partie.');
  await expect(page.getByTestId('companion-streaming-note')).toBeVisible();
  await page.evaluate(() => (window as Window & { __finishAlbert?: () => void }).__finishAlbert?.());
  await expect(page.getByTestId('companion-answer')).toContainText('Première partie. Conclusion.');
  await expect(page.getByTestId('companion-streaming-note')).toHaveCount(0);
});
