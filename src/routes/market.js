const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 3600 });

const FRED_BASE = 'https://api.stlouisfed.org/fred/series/observations';

const SERIES_CONFIG = {
  HOUST:       { label: 'Housing Starts', unit: 'thousands of units, seasonally adjusted annual rate' },
  PERMIT:      { label: 'Building Permits', unit: 'thousands of units, seasonally adjusted annual rate' },
  MSPUS:       { label: 'Median Home Price', unit: 'USD' },
  MORTGAGE30US:{ label: '30-Year Fixed Mortgage Rate', unit: 'percent' },
  CSUSHPINSA:  { label: 'Case-Shiller Home Price Index', unit: 'index (Jan 2000 = 100)' }
};

async function fetchSeries(seriesId) {
  const cacheKey = `market_${seriesId}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const FRED_KEY = process.env.FRED_API_KEY;
  if (!FRED_KEY) throw new Error('FRED_API_KEY not configured');

  const { data } = await axios.get(FRED_BASE, {
    params: {
      series_id: seriesId,
      api_key: FRED_KEY,
      file_type: 'json',
      limit: 13,
      sort_order: 'desc'
    },
    timeout: 15000
  });

  const obs = (data.observations || []).filter(o => o.value !== '.').reverse();
  const result = { id: seriesId, ...SERIES_CONFIG[seriesId] };

  if (obs.length >= 2) {
    const latest = parseFloat(obs[obs.length - 1].value);
    const prev = parseFloat(obs[obs.length - 2].value);
    const yearAgo = obs.length >= 13 ? parseFloat(obs[obs.length - 13].value) : parseFloat(obs[0].value);

    result.latest_date = obs[obs.length - 1].date;
    result.latest_value = latest;
    result.mom_change_pct = prev ? parseFloat(((latest - prev) / prev * 100).toFixed(2)) : null;
    result.yoy_change_pct = yearAgo ? parseFloat(((latest - yearAgo) / yearAgo * 100).toFixed(2)) : null;
    result.history = obs.slice(-12).map(o => ({ date: o.date, value: parseFloat(o.value) }));
  } else if (obs.length === 1) {
    result.latest_date = obs[0].date;
    result.latest_value = parseFloat(obs[0].value);
    result.history = obs.map(o => ({ date: o.date, value: parseFloat(o.value) }));
  } else {
    result.error = 'No data available';
  }

  cache.set(cacheKey, result);
  return result;
}

router.get('/', async (req, res) => {
  try {
    const { series } = req.query;

    let targetSeries = Object.keys(SERIES_CONFIG);
    if (series) {
      // Allow filtering by specific series IDs (comma-separated)
      const requested = series.toUpperCase().split(',').map(s => s.trim());
      targetSeries = requested.filter(s => SERIES_CONFIG[s]);
      if (targetSeries.length === 0) {
        return res.status(400).json({ success: false, error: `Unknown series. Valid: ${Object.keys(SERIES_CONFIG).join(', ')}` });
      }
    }

    const results = await Promise.all(targetSeries.map(fetchSeries));

    const indicators = {};
    results.forEach(r => { indicators[r.id] = r; });

    res.json({
      success: true,
      as_of: new Date().toISOString().split('T')[0],
      indicators,
      source: 'FRED (Federal Reserve Economic Data)'
    });
  } catch (err) {
    console.error('[market]', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
