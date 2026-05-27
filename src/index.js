require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), override: true });
const express = require('express');
const cors = require('cors');
const { paymentMiddleware, x402ResourceServer } = require('@x402/express');
const { bazaarResourceServerExtension } = require('@x402/extensions');
const { ExactEvmScheme } = require('@x402/evm/exact/server');
const { HTTPFacilitatorClient } = require('@x402/core/server');

const pricesRouter = require('./routes/prices');
const rentalsRouter = require('./routes/rentals');
const marketRouter = require('./routes/market');
const mcpRouter = require('./routes/mcp');

const app = express();
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3011;
const PAY_TO = process.env.PAY_TO_ADDRESS || '0x24FAcafEB49b4e3FACF0B3e69604A2F4640c9bf2';
const X402_NETWORK = process.env.X402_NETWORK || 'eip155:8453';
const FACILITATOR_URL = process.env.FACILITATOR_URL || 'https://x402.org/facilitator';

app.get('/openapi.json', (req, res) => res.sendFile(require('path').join(__dirname, 'openapi.json')));
app.get('/health', (req, res) => res.json({ status: 'ok', service: 'agentproperty', port: PORT }));
app.get('/.well-known/oauth-protected-resource', (req, res) => {
  res.json({ resource: 'https://property.memoryapi.org/mcp', authorization_servers: [], bearer_methods_supported: [], resource_documentation: 'https://memoryapi.org' });
});
app.get('/.well-known/oauth-authorization-server', (req, res) => {
  res.status(404).json({ error: 'No OAuth required.' });
});

app.use('/mcp', mcpRouter);

try {
  const { createFacilitatorConfig } = require('@coinbase/x402');
  const rawConfig = createFacilitatorConfig(process.env.CDP_API_KEY_NAME, process.env.CDP_API_KEY_PRIVATE_KEY);
  const facilitatorClient = new HTTPFacilitatorClient({ url: rawConfig.url, createAuthHeaders: rawConfig.createAuthHeaders });
  const x402Server = new x402ResourceServer(facilitatorClient)
    .register(X402_NETWORK, new ExactEvmScheme())
    .registerExtension(bazaarResourceServerExtension);

  app.use(paymentMiddleware(
    {
      'GET /x402/property/prices': {
        accepts: [{ scheme: 'exact', price: '$0.001', network: X402_NETWORK, payTo: PAY_TO }],
        description: 'US home price data — national median (FRED) or metro-level Zillow ZHVI. YoY change and 12-month history.',
        extensions: { bazaar: { info: {
          description: 'US residential home price data. National median home price from FRED (MSPUS) or metro-level Zillow Home Value Index (ZHVI). Includes current value, year-over-year change, and 12-month history.',
          input: { type: 'http', method: 'GET',
            queryParams: { metro: 'New York, NY', limit: '12' },
            schema: { properties: {
              metro: { type: 'string', description: 'Metro area name (e.g. "New York, NY"). Omit for national.' },
              state: { type: 'string', description: '2-letter state code to get all metros in a state.' },
              type: { type: 'string', description: 'national or metro (default: national)' },
              limit: { type: 'string', description: 'Historical data points (default 12)' }
            }, required: [] }
          },
          output: { example: { success: true, type: 'national', current_value: 425000, yoy_change_pct: 4.2, history: [{ date: '2024-01-01', value: 408000 }], source: 'FRED MSPUS' } }
        }}}
      },

      'GET /x402/property/rentals': {
        accepts: [{ scheme: 'exact', price: '$0.001', network: X402_NETWORK, payTo: PAY_TO }],
        description: 'US rental market data — BLS rent CPI indices from FRED. National rent index, YoY change.',
        extensions: { bazaar: { info: {
          description: 'US rental market data from FRED BLS CPI series. Returns rent of primary residence index (CUSR0000SEHA and CUUR0000SEHA) with current value, year-over-year change, and monthly history.',
          input: { type: 'http', method: 'GET',
            queryParams: { limit: '12' },
            schema: { properties: {
              limit: { type: 'string', description: 'Number of historical data points (default 12)' },
              metro: { type: 'string', description: 'Metro area (note: returns national data)' }
            }, required: [] }
          },
          output: { example: { success: true, national_rent_index: { current_value: 352.4, yoy_change: 5.1 }, source: 'FRED BLS CPI' } }
        }}}
      },

      'GET /x402/property/market': {
        accepts: [{ scheme: 'exact', price: '$0.001', network: X402_NETWORK, payTo: PAY_TO }],
        description: 'US housing market indicators — housing starts, permits, home prices, mortgage rates, Case-Shiller index.',
        extensions: { bazaar: { info: {
          description: 'Key US housing market indicators from FRED: housing starts (HOUST), building permits (PERMIT), median home price (MSPUS), 30-year mortgage rate (MORTGAGE30US), Case-Shiller home price index (CSUSHPINSA).',
          input: { type: 'http', method: 'GET',
            queryParams: { series: 'HOUST,MORTGAGE30US' },
            schema: { properties: {
              series: { type: 'string', description: 'Comma-separated FRED series IDs (default: all 5 indicators)' }
            }, required: [] }
          },
          output: { example: { success: true, indicators: { MORTGAGE30US: { label: '30-Year Fixed Mortgage Rate', latest_value: 6.87, yoy_change_pct: -0.3 } }, source: 'FRED' } }
        }}}
      }
    },
    x402Server,
    { afterSettle: (req, res, next, s) => { const e = s?.extensionResponses; if (e) console.log('[CDP] EXTENSION-RESPONSES:', JSON.stringify(e)); next(); } },
    null, true
  ));

  console.log('✅ x402 payment middleware registered');
} catch (err) {
  console.warn('⚠️  x402 middleware skipped:', err.message);
}

app.use('/x402/property/prices', pricesRouter);
app.use('/x402/property/rentals', rentalsRouter);
app.use('/x402/property/market', marketRouter);

app.listen(PORT, () => console.log(`AgentProperty running on port ${PORT}`));
