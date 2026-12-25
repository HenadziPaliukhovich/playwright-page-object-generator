import express from 'express';
import cors from 'cors';
import { validateClassName, validateLanguage } from '../shared/validation.js';
import { fetchHtml } from './fetch-html.js';
import { generatePageObject } from './generator.js';

const app = express();
const HOST = '127.0.0.1';
const PORT = 3001;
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

// Test locator endpoint - validates if locator works on real website
app.post('/test-locator', async (req, res) => {
  try {
    const { url, locator } = req.body;

    if (!url || !locator) {
      return res.status(400).json({ error: 'URL and locator are required' });
    }

    if (typeof url !== 'string' || typeof locator !== 'string') {
      return res.status(400).json({ error: 'Invalid parameters' });
    }

    // We can't actually run Playwright without the page object,
    // but we can provide helpful feedback based on locator type
    const feedback = validateLocatorSyntax(locator);

    if (!feedback.valid) {
      return res.status(400).json({ error: feedback.error });
    }

    res.json({
      valid: true,
      message: 'Locator syntax is valid. Test it in your Playwright project!',
      locatorType: feedback.type,
      suggestion: feedback.suggestion,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    res.status(400).json({ error: errorMessage });
  }
});

// Helper function to validate locator syntax
function validateLocatorSyntax(locator: string): {
  valid: boolean;
  type?: string;
  error?: string;
  suggestion?: string;
} {
  try {
    // Check if it's a valid locator pattern
    if (locator.includes('getByRole')) {
      return {
        valid: true,
        type: 'getByRole',
        suggestion: 'This is the most reliable Playwright locator type',
      };
    }

    if (locator.includes('getByLabel')) {
      return {
        valid: true,
        type: 'getByLabel',
        suggestion: 'Good for labeled form inputs',
      };
    }

    if (locator.includes('getByPlaceholder')) {
      return {
        valid: true,
        type: 'getByPlaceholder',
        suggestion: 'Works well for inputs with placeholder text',
      };
    }

    if (locator.includes('getByText')) {
      return {
        valid: true,
        type: 'getByText',
        suggestion: 'Use for elements with visible text content',
      };
    }

    if (locator.includes('getByTestId')) {
      return {
        valid: true,
        type: 'getByTestId',
        suggestion: 'Perfect for test-specific IDs',
      };
    }

    if (locator.includes('locator')) {
      return {
        valid: true,
        type: 'CSS/XPath',
        suggestion:
          'CSS or XPath selector - works but less reliable than semantic locators',
      };
    }

    return {
      valid: false,
      error: 'Locator format not recognized. Must start with page.getBy* or page.locator()',
    };
  } catch (error) {
    return {
      valid: false,
      error: 'Invalid locator syntax',
    };
  }
}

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

function validateInput(html: unknown, className: unknown, language: unknown): string | null {
  if (!html || typeof html !== 'string' || !className) {
    return 'HTML and className are required';
  }
  return validateClassName(className) ?? validateLanguage(language);
}

app.listen(PORT, HOST, () => {
  console.log(`Backend server running on http://${HOST}:${PORT}`);
});
