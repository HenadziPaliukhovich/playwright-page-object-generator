import express from 'express';
import cors from 'cors';
import { validateClassName, validateLanguage } from '../shared/validation.js';
import { BrowserUnavailableError, checkLocators } from './check-locators.js';
import { fetchHtml } from './fetch-html.js';
import { generatePageObject } from './generator.js';

export const app = express();
const FRONTEND_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

app.use(cors({ origin: FRONTEND_ORIGINS }));
app.use(express.json({ limit: '10mb' }));

app.post('/fetch-url', async (req, res) => {
  try {
    const { url } = req.body;

    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'URL is required' });
    }

    const html = await fetchHtml(url);
    res.json({ html });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    res.status(400).json({ error: errorMessage });
  }
});

app.post('/generate', (req, res) => {
  try {
    const { html, className, language = 'typescript' } = req.body;
    const invalid = validateInput(html, className, language);
    if (invalid) {
      return res.status(400).json({ error: invalid });
    }

    res.json(generatePageObject(html, className, language));
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: errorMessage });
  }
});

// Takes the same input as /generate and derives the locators from it again, so clients cannot send their own
app.post('/check-locators', async (req, res) => {
  try {
    const { html, className, language = 'typescript' } = req.body;
    const invalid = validateInput(html, className, language);
    if (invalid) {
      return res.status(400).json({ error: invalid });
    }

    const { locators } = generatePageObject(html, className, language);
    res.json({ results: await checkLocators(html, locators) });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    res.status(error instanceof BrowserUnavailableError ? 503 : 500).json({ error: errorMessage });
  }
});

function validateInput(html: unknown, className: unknown, language: unknown): string | null {
  if (!html || typeof html !== 'string' || !className) {
    return 'HTML and className are required';
  }
  return validateClassName(className) ?? validateLanguage(language);
}
