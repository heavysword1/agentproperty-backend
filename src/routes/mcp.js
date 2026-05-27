const express = require('express');
const axios = require('axios');
const router = express.Router();

const BASE_URL = process.env.PUBLIC_URL || 'http://localhost:3011';

const TOOLS = [
  {
    name: 'get_home_prices',
    description: 'Get US home price data. Returns national median home price (FRED MSPUS) or metro-level Zillow ZHVI data. Includes current value, YoY change, and 12-month history.',
    inputSchema: {
      type: 'object',
      properties: {
        metro: { type: 'string', description: 'Metro area name (e.g. "New York, NY", "Los Angeles, CA"). If omitted, returns national data.' },
        state: { type: 'string', description: '2-letter state code to get all metros in a state (e.g. TX, CA).' },
        type: { type: 'string', description: 'Data type: national or metro (default: national)', default: 'national' },
        limit: { type: 'number', description: 'Number of historical data points (default 12)', default: 12 }
      }
    }
  },
  {
    name: 'get_rental_data',
    description: 'Get US rental market data from FRED BLS CPI series. Returns national rent index, YoY change, and monthly history.',
    inputSchema: {
      type: 'object',
      properties: {
        metro: { type: 'string', description: 'Metro area (optional; national data returned regardless)' },
        limit: { type: 'number', description: 'Number of historical data points (default 12)', default: 12 }
      }
    }
  },
  {
    name: 'get_market_indicators',
    description: 'Get key US housing market indicators from FRED: housing starts, building permits, median home price, 30-year mortgage rate, and Case-Shiller index.',
    inputSchema: {
      type: 'object',
      properties: {
        series: { type: 'string', description: 'Comma-separated FRED series IDs to filter (e.g. "HOUST,MORTGAGE30US"). Valid: HOUST, PERMIT, MSPUS, MORTGAGE30US, CSUSHPINSA. Default: all.' }
      }
    }
  }
];

async function executeTool(name, args) {
  switch (name) {
    case 'get_home_prices': {
      const { metro, state, type, limit } = args;
      const params = {};
      if (metro) params.metro = metro;
      if (state) params.state = state;
      if (type) params.type = type;
      if (limit) params.limit = limit;
      const { data } = await axios.get(`${BASE_URL}/x402/property/prices`, { params, timeout: 30000 });
      return data;
    }
    case 'get_rental_data': {
      const { metro, limit } = args;
      const params = {};
      if (metro) params.metro = metro;
      if (limit) params.limit = limit;
      const { data } = await axios.get(`${BASE_URL}/x402/property/rentals`, { params, timeout: 15000 });
      return data;
    }
    case 'get_market_indicators': {
      const { series } = args;
      const params = {};
      if (series) params.series = series;
      const { data } = await axios.get(`${BASE_URL}/x402/property/market`, { params, timeout: 15000 });
      return data;
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

router.get('/', (req, res) => {
  res.json({
    name: 'AgentProperty',
    version: '1.0.0',
    transport: 'http',
    protocol: 'mcp',
    tools: TOOLS.map(t => t.name)
  });
});

router.post('/', async (req, res) => {
  const { method, params, id } = req.body;
  try {
    let result;
    switch (method) {
      case 'initialize':
        result = {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'AgentProperty', version: '1.0.0' }
        };
        break;
      case 'tools/list':
        result = { tools: TOOLS };
        break;
      case 'tools/call': {
        const { name, arguments: args = {} } = params;
        const toolResult = await executeTool(name, args);
        result = { content: [{ type: 'text', text: JSON.stringify(toolResult, null, 2) }] };
        break;
      }
      default:
        return res.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
    }
    res.json({ jsonrpc: '2.0', id, result });
  } catch (err) {
    res.json({ jsonrpc: '2.0', id, error: { code: -32000, message: err.message } });
  }
});

module.exports = router;
