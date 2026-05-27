const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 3600 });

const FRED_BASE = 'https://api.stlouisfed.org/fred/series/observations';

async function getFredSeries(seriesId, limit = 13) {
  const cacheKey = `fred_${seriesId}_${limit}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const FRED_KEY = process.env.FRED_API_KEY;
  if (!FRED_KEY) throw new Error('FRED_API_KEY not configured');

  const { data } = await axios.get(FRED_BASE, {
    params: {
      series_id: seriesId,
      api_key: FRED_KEY,
      file_type: 'json',
      limit,
      sort_order: 'desc'
    },
    timeout: 15000
  });

  const obs = (data.observations || []).filter(o => o.value !== '.').reverse();
  cache.set(cacheKey, obs);
  return obs;
}

router.get('/', async (req, res) => {
  try {
    const { metro, limit = 12 } = req.query;
    const lim = parseInt(limit) || 12;

    // Primary: rent of primary residence CPI (BLS via FRED)
    const rentObs = await getFredSeries('CUSR0000SEHA', lim + 1);
    const history = rentObs.map(o => ({ date: o.date, value: parseFloat(o.value) }));

    const current = history[history.length - 1]?.value;
    const yearAgo = history[0]?.value;
    const yoyChange = (current && yearAgo) ? ((current - yearAgo) / yearAgo * 100).toFixed(2) : null;

    // Secondary: all urban rent CPI
    const rentAllObs = await getFredSeries('CUUR0000SEHA', lim + 1);
    const historyAll = rentAllObs.map(o => ({ date: o.date, value: parseFloat(o.value) }));
    const currentAll = historyAll[historyAll.length - 1]?.value;
    const yearAgoAll = historyAll[0]?.value;
    const yoyAll = (currentAll && yearAgoAll) ? ((currentAll - yearAgoAll) / yearAgoAll * 100).toFixed(2) : null;

    const result = {
      success: true,
      national_rent_index: {
        series: 'CUSR0000SEHA',
        description: 'Rent of Primary Residence CPI (Urban)',
        current_value: current,
        yoy_change: yoyChange ? parseFloat(yoyChange) : null,
        history: history.slice(-lim)
      },
      rent_all_urban: {
        series: 'CUUR0000SEHA',
        description: 'Rent of Primary Residence CPI (All Urban Consumers)',
        current_value: currentAll,
        yoy_change: yoyAll ? parseFloat(yoyAll) : null,
        history: historyAll.slice(-lim)
      },
      note: metro ? `Metro-level rent data not available via FRED; showing national indices` : undefined,
      source: 'FRED (BLS CPI Rent Series)'
    };

    // Remove undefined keys
    if (!result.note) delete result.note;

    res.json(result);
  } catch (err) {
    console.error('[rentals]', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
